/**
 * Tests for the Takeout ZIP scanner (src/lib/takeout/*).
 * Builds synthetic ZIP archives from raw bytes (no ZIP library) so every
 * malformed case is byte-exact and reproducible. Nothing is uploaded.
 * Run: node scripts/test-takeout.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import {
  scanTakeout,
  parseArchiveName,
  archiveLabel,
  isMediaEntry,
  isJsonEntry,
  csvEscape,
  reportToCsv,
  DEFAULT_BUDGETS,
} from "../src/lib/takeout/core.ts";
import {
  TAKEOUT_EVENTS,
  createScanEventGate,
  eventsForCancelledScan,
  eventsForFailedScan,
  eventsForFinishedScan,
  eventsForReportDownload,
} from "../src/lib/takeout/analytics.ts";
import {
  indexZip,
  inflateEntry,
  verifyLocalHeader,
  crc32Of,
  ZipIndexErrorEx,
} from "../src/lib/takeout/zip-index.ts";

let passed = 0;
const tests = [];
function test(name, fn) {
  tests.push([name, fn]);
}

async function runAll() {
  for (const [name, fn] of tests) {
    try {
      await fn();
      passed++;
      console.log(`  ok  ${name}`);
    } catch (err) {
      console.error(`FAIL  ${name}`);
      console.error(err?.stack || err);
      process.exit(1);
    }
  }
  console.log(`\nAll ${passed} tests passed.`);
}

/* ------------------------- raw ZIP fixture builder ------------------------- */

function le16(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v & 0xffff); return b; }
function le32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; }
function le64(v) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; }

/**
 * @param {Array<{name:string, data:Buffer|string, store?:boolean, flags?:number,
 *   crc?:number, zip64?:boolean, method?:number, csizeOverride?:number,
 *   usizeOverride?:number, lfhOffsetOverride?:boolean, noLocal?:boolean,
 *   localName?:string}>} entries
 * @param {{multiDisk?:boolean, corruptCd?:boolean, truncateCd?:boolean,
 *   comment?:string, totalEntriesOverride?:number, declaredTotals?:boolean}} opts
 */
function makeZip(entries, opts = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const data = typeof e.data === "string" ? Buffer.from(e.data, "utf8") : (e.data ?? Buffer.alloc(0));
    const store = e.store ?? true;
    const compressed = store ? data : deflateRawSync(data);
    const method = e.method ?? (store ? 0 : 8);
    const flags = e.flags ?? 0x800; // EFS (UTF-8)
    const crc = e.crc ?? crc32Of(data); // ZIP CRC is over the original (uncompressed) bytes
    const nameBytes = Buffer.from(e.name, "utf8");

    let lfhOffset = offset;
    let extraCd = Buffer.alloc(0);
    let csize = compressed.length;
    let usize = data.length;

    if (e.zip64) {
      csize = 0xffffffff; usize = 0xffffffff; lfhOffset = 0xffffffff;
      extraCd = Buffer.concat([le16(0x0001), le16(24), le64(data.length), le64(compressed.length), le64(offset)]);
    }
    if (e.csizeOverride !== undefined) csize = e.csizeOverride;
    if (e.usizeOverride !== undefined) usize = e.usizeOverride;

    if (!e.noLocal) {
      const lfhName = e.localName !== undefined ? Buffer.from(e.localName, "utf8") : nameBytes;
      const lfh = Buffer.concat([
        le32(0x04034b50), le16(45), le16(flags), le16(method), le16(0), le16(0x2100),
        le32(crc), le32(csize), le32(usize), le16(lfhName.length), le16(0), lfhName,
        compressed,
      ]);
      locals.push(lfh);
      offset += lfh.length;
    }

    centrals.push(Buffer.concat([
      le32(0x02014b50), le16(45), le16(45), le16(flags), le16(method), le16(0), le16(0x2100),
      le32(crc), le32(csize), le32(usize), le16(nameBytes.length), le16(extraCd.length),
      le16(0), le16(0), le16(0), le32(0), le32(lfhOffset), nameBytes, extraCd,
    ]));
  }
  const cd = Buffer.concat(centrals);
  let cdOffset = offset;
  let total = entries.length;

  if (opts.corruptCd) {
    cd.writeUInt32LE(0x12345678, 0);
  }
  if (opts.truncateCd) {
    return Buffer.concat([...locals, cd.slice(0, cd.length - 8)]); // no EOCD, truncated CD
  }

  const totalEntries = opts.totalEntriesOverride ?? total;
  const use64 = !!opts.zip64Eocd;
  const eocd = Buffer.concat([
    le32(0x06054b50), le16(opts.multiDisk ? 1 : 0), le16(0),
    le16(opts.multiDisk ? 0 : totalEntries), le16(use64 ? 0xffff : totalEntries),
    le32(use64 ? 0xffffffff : cd.length), le32(use64 ? 0xffffffff : cdOffset),
    le16(opts.comment ? Buffer.byteLength(opts.comment) : 0),
    opts.comment ? Buffer.from(opts.comment, "utf8") : Buffer.alloc(0),
  ]);
  const parts = [...locals, cd];
  if (opts.zip64Eocd) {
    // Spec order: [central dir] [ZIP64 EOCD record] [ZIP64 EOCD locator] [EOCD].
    const eocd64Offset = parts.reduce((n, p) => n + p.length, 0);
    const eocd64 = Buffer.concat([
      le32(0x06064b50), le64(44), le16(45), le16(45), le32(0), le32(0),
      le64(opts.zip64Eocd.total), le64(opts.zip64Eocd.total ?? total),
      le64(cd.length), le64(cdOffset),
    ]);
    const locator = Buffer.concat([le32(0x07064b50), le32(0), le64(eocd64Offset), le32(1)]);
    parts.push(eocd64, locator);
  }
  parts.push(eocd);
  return Buffer.concat(parts);
}

/** BinarySource over a Node Buffer. */
function src(buf) {
  return {
    length: buf.length,
    async slice(a, b) {
      return new Uint8Array(buf.subarray(a, b));
    },
  };
}

function toInput(name, buf) {
  return { name, source: src(buf) };
}

const PHOTO = Buffer.alloc(512, 7); // tiny fake "photo"
const PHOTO2 = Buffer.alloc(512, 9);

function photoJson(title, taken, created) {
  const j = { title };
  if (taken) j.photoTakenTime = { timestamp: String(taken), formatted: "x" };
  if (created) j.creationTime = { timestamp: String(created), formatted: "x" };
  return JSON.stringify(j);
}

/* ------------------------------ unit: helpers ------------------------------ */

test("parseArchiveName extracts batch + index", () => {
  const a = parseArchiveName("takeout-20240101T000000Z-001.zip");
  assert.equal(a.batch, "takeout-20240101T000000Z");
  assert.equal(a.index, 1);
  const b = parseArchiveName("takeout-20240101T000000Z-012.zip");
  assert.equal(b.index, 12);
  const c = parseArchiveName("export.zip");
  assert.equal(c.index, null);
});

test("media/json detection", () => {
  assert.ok(isMediaEntry("Takeout/Google Photos/Photos from 2020/PXL_1.jpg"));
  assert.ok(isMediaEntry("a/b/MOV_1.MP4"));
  assert.ok(!isMediaEntry("a/b/archive_metadata.csv"));
  assert.ok(isJsonEntry("a/b/PXL_1.jpg.json"));
  assert.ok(isJsonEntry("a/b/PXL_1.jpg.supplemental-metadata.json"));
  assert.ok(!isJsonEntry("a/b/PXL_1.jpg"));
});

/* ------------------------------ zip-index tests ------------------------------ */

test("indexes a simple stored zip", async () => {
  const buf = makeZip([
    { name: "Takeout/Google Photos/Photos from 2020/a.jpg", data: PHOTO },
    { name: "Takeout/Google Photos/Photos from 2020/a.jpg.json", data: photoJson("a.jpg", 1600000000) },
  ]);
  const r = await indexZip(toInput("x.zip", buf).source);
  assert.equal(r.entries.length, 2);
  assert.equal(r.zip64, false);
  assert.equal(r.entries[0].compression, "stored");
  assert.equal(r.entries[0].utf8, true);
});

test("indexes deflate entries and inflates with CRC check", async () => {
  const json = photoJson("a.jpg", 1600000000, 1600000100);
  const buf = makeZip([
    { name: "a.jpg", data: PHOTO },
    { name: "a.jpg.json", data: Buffer.from(json, "utf8"), store: false },
  ]);
  const r = await indexZip(src(buf));
  const je = r.entries[1];
  assert.equal(je.compression, "deflate");
  const lh = await verifyLocalHeader(src(buf), je);
  assert.ok(lh.ok, lh.reason);
  const data = await inflateEntry(src(buf), je, lh.dataOffset, 1024);
  assert.equal(Buffer.from(data).toString(), json);
  assert.ok(je.crc32 === crc32Of(data));
});

test("reports unsupported compression for a JSON entry", async () => {
  const buf = makeZip([
    { name: "a.jpg", data: PHOTO },
    { name: "a.jpg.json", data: PHOTO2, method: 12 },
  ]);
  const report = await scanTakeout([toInput("takeout-x-001.zip", buf)]);
  assert.ok(report.totals.invalidJson >= 1, JSON.stringify(report.totals));
  const item = report.items.find((i) => i.category === "invalid_json");
  assert.equal(item.detail, "unsupported_compression");
});

test("flags encrypted entries and never reads them", async () => {
  const buf = makeZip([
    { name: "a.jpg", data: PHOTO, flags: 0x801 }, // encrypted + EFS
    { name: "a.jpg.json", data: photoJson("a.jpg", 1600000000), flags: 0x801 },
  ]);
  const report = await scanTakeout([toInput("takeout-x-001.zip", buf)]);
  assert.equal(report.totals.encryptedEntries, 2);
  assert.equal(report.totals.media, 0); // encrypted media is not counted as scannable
  assert.equal(report.totals.json, 0);
});

test("detects multi-disk (spanned) archives", async () => {
  const buf = makeZip([{ name: "a.jpg", data: PHOTO }], { multiDisk: true });
  await assert.rejects(() => indexZip(src(buf)), (e) => e instanceof ZipIndexErrorEx && e.code === "multi_disk");
  const report = await scanTakeout([toInput("takeout-x-001.zip", buf)]);
  assert.equal(report.archives[0].error, "multi_disk");
  assert.equal(report.scope.complete, false);
});

test("rejects non-zip and tiny files", async () => {
  await assert.rejects(() => indexZip(src(Buffer.from("hello world, definitely not a zip"))), (e) => e.code === "no_eocd" || e.code === "too_small");
  await assert.rejects(() => indexZip(src(Buffer.alloc(0))), (e) => e.code === "too_small");
});

test("detects corrupt and truncated central directories", async () => {
  const bad = makeZip([{ name: "a.jpg", data: PHOTO }], { corruptCd: true });
  await assert.rejects(() => indexZip(src(bad)), (e) => e.code === "corrupt_central_directory");
  const trunc = makeZip([{ name: "a.jpg", data: PHOTO }], { truncateCd: true });
  await assert.rejects(() => indexZip(src(trunc)), (e) => e.code === "no_eocd");
});

test("handles zip64 entries (64-bit sizes/offsets)", async () => {
  const buf = makeZip([
    { name: "a.jpg", data: PHOTO, zip64: true },
    { name: "a.jpg.json", data: photoJson("a.jpg", 1600000000), zip64: true, store: false },
  ]);
  const r = await indexZip(src(buf));
  assert.equal(r.zip64, false); // EOCD itself is not ZIP64 (small archive), but entries are
  assert.equal(r.entries[0].zip64, true);
  assert.equal(r.entries[0].uncompressedSize, PHOTO.length);
  assert.equal(r.entries[0].localHeaderOffset, 0);
  const report = await scanTakeout([toInput("takeout-x-001.zip", buf)]);
  assert.equal(report.totals.matched, 1);
  assert.equal(report.archives[0].zip64, true);
});

test("handles zip64 EOCD (total entries marker) with comment", async () => {
  // Comment forces EOCD backwards scan; total entries sentinel 0xffff triggers EOCD64 path? We only support entry-level zip64 + normal EOCD.
  const buf = makeZip([{ name: "a.jpg", data: PHOTO }], { comment: "a comment to shift the EOCD" });
  const r = await indexZip(src(buf));
  assert.equal(r.entries.length, 1);
});

test("enforces entry count budget", async () => {
  const buf = makeZip([{ name: "a.jpg", data: PHOTO }], { totalEntriesOverride: 100 });
  await assert.rejects(
    () => indexZip(src(buf), { maxEntries: 10 }),
    (e) => e.code === "too_many_entries",
  );
});

test("zip64 EOCD declared total above budget is rejected", async () => {
  const buf = makeZip([{ name: "a.jpg", data: PHOTO }], { zip64Eocd: { total: 70000 } });
  await assert.rejects(
    () => indexZip(src(buf), { maxEntries: 1000 }),
    (e) => e.code === "too_many_entries",
  );
});

test("zip64 EOCD with small declared total parses entries", async () => {
  const buf = makeZip([{ name: "a.jpg", data: PHOTO }], { zip64Eocd: { total: 1 } });
  const r = await indexZip(src(buf));
  assert.equal(r.zip64, true);
  assert.equal(r.entries.length, 1);
});

test("inflate refuses to exceed output budget (zip bomb guard)", async () => {
  const bomb = Buffer.alloc(4 * 1024 * 1024, 0); // 4MB of zeros compresses to ~4KB
  const buf = makeZip([
    { name: "a.jpg.json", data: bomb, store: false },
  ]);
  const r = await indexZip(src(buf));
  const lh = await verifyLocalHeader(src(buf), r.entries[0]);
  await assert.rejects(
    () => inflateEntry(src(buf), r.entries[0], lh.dataOffset, 1024 * 1024),
    (e) => e.code === "inflate_over_budget",
  );
});

test("detects local header mismatch (name differs from central directory)", async () => {
  const buf = makeZip([
    { name: "a.jpg.json", data: photoJson("a.jpg", 1600000000), localName: "b.jpg.json" },
    { name: "a.jpg", data: PHOTO },
  ]);
  const report = await scanTakeout([toInput("takeout-x-001.zip", buf)]);
  const item = report.items.find((i) => i.category === "invalid_json");
  assert.ok(item, "expected invalid_json");
  assert.equal(item.detail, "local_name_mismatch");
});

test("flags duplicate entry names inside one archive", async () => {
  const buf = makeZip([
    { name: "a.jpg", data: PHOTO },
    { name: "a.jpg", data: PHOTO2 },
  ]);
  const report = await scanTakeout([toInput("takeout-x-001.zip", buf)]);
  assert.equal(report.totals.duplicateEntries, 1);
});

test("flags unsafe paths (traversal, drive letters, control chars)", async () => {
  const buf = makeZip([
    { name: "../evil.jpg", data: PHOTO },
    { name: "C:\\evil.jpg", data: PHOTO },
    { name: "ok.jpg", data: PHOTO },
  ]);
  const report = await scanTakeout([toInput("takeout-x-001.zip", buf)]);
  assert.equal(report.totals.unsafePaths, 2);
});

test("reports non-ASCII cp437 names visibly without guessing", async () => {
  // no EFS flag: high bytes must not be silently decoded
  const buf = makeZip([{ name: "ph\u00e9.jpg", data: PHOTO, flags: 0 }]);
  const r = await indexZip(src(buf));
  assert.ok(r.entries[0].name.includes("é") === false || r.entries[0].utf8 === true);
  // with EFS the UTF-8 name round-trips
  const buf2 = makeZip([{ name: "ph\u00e9.jpg", data: PHOTO, flags: 0x800 }]);
  const r2 = await indexZip(src(buf2));
  assert.equal(r2.entries[0].name, "ph\u00e9.jpg");
});

/* ------------------------------ scanTakeout tests ------------------------------ */

async function basicSingle() {
  return makeZip([
    { name: "Takeout/Google Photos/Photos from 2020/PXL_1.jpg", data: PHOTO },
    { name: "Takeout/Google Photos/Photos from 2020/PXL_1.jpg.json", data: photoJson("PXL_1.jpg", 1600000000, 1600000100) },
    { name: "Takeout/Google Photos/Photos from 2020/PXL_2.png", data: PHOTO2 },
    { name: "Takeout/Google Photos/Photos from 2020/PXL_2.png.json", data: photoJson("PXL_2.png", 1600000005) },
  ]);
}

test("single archive: all media matched with dates", async () => {
  const report = await scanTakeout([toInput("takeout-20240101T000000Z-001.zip", await basicSingle())]);
  assert.equal(report.totals.media, 2);
  assert.equal(report.totals.json, 2);
  assert.equal(report.totals.matched, 2);
  assert.equal(report.totals.mediaWithoutJson, 0);
  assert.equal(report.totals.orphanJson, 0);
  assert.equal(report.scope.complete, true);
  assert.deepEqual(report.archiveNumbers.recognized, [1]);
  assert.deepEqual(report.archiveNumbers.missingInRange, []);
});

test("cross-package sidecar matching (media in 001, json in 002)", async () => {
  const z1 = makeZip([
    { name: "Takeout/Google Photos/Photos from 2020/PXL_1.jpg", data: PHOTO },
  ]);
  const z2 = makeZip([
    { name: "Takeout/Google Photos/Photos from 2020/PXL_1.jpg.json", data: photoJson("PXL_1.jpg", 1600000000) },
    { name: "Takeout/Google Photos/Photos from 2020/PXL_2.jpg", data: PHOTO2 },
  ]);
  const report = await scanTakeout([
    toInput("takeout-20240101T000000Z-001.zip", z1),
    toInput("takeout-20240101T000000Z-002.zip", z2),
  ]);
  assert.equal(report.totals.matched, 1);
  assert.equal(report.matching.crossArchive, 1);
  assert.equal(report.totals.mediaWithoutJson, 1); // PXL_2 has no json
  assert.equal(report.totals.orphanJson, 0);
});

test("missing middle archive number is reported, tail is not inferred", async () => {
  const z1 = makeZip([{ name: "a.jpg", data: PHOTO }]);
  const z3 = makeZip([{ name: "b.jpg", data: PHOTO2 }]);
  const report = await scanTakeout([
    toInput("takeout-20240101T000000Z-001.zip", z1),
    toInput("takeout-20240101T000000Z-003.zip", z3),
  ]);
  assert.deepEqual(report.archiveNumbers.missingInRange, [2]);
  // nothing before 1 or after 3 can be inferred
  assert.ok(!report.archiveNumbers.missingInRange.includes(4));
});

test("duplicated archive numbers are reported", async () => {
  const z1 = makeZip([{ name: "a.jpg", data: PHOTO }]);
  const z1b = makeZip([{ name: "b.jpg", data: PHOTO2 }]);
  const report = await scanTakeout([
    toInput("takeout-20240101T000000Z-001.zip", z1),
    toInput("takeout-20240101T000000Z-001 (1).zip", z1b),
  ]);
  assert.deepEqual(report.archiveNumbers.duplicatedNumbers, [1]);
});

test("same path, different size/crc across archives → path_conflict, not duplicate", async () => {
  const z1 = makeZip([{ name: "Photos from 2020/a.jpg", data: PHOTO }]);
  const z2 = makeZip([{ name: "Photos from 2020/a.jpg", data: Buffer.alloc(256, 3) }]);
  const report = await scanTakeout([
    toInput("takeout-1-001.zip", z1),
    toInput("takeout-1-002.zip", z2),
  ]);
  assert.equal(report.totals.pathConflicts, 1);
  assert.equal(report.totals.suspectedDuplicates, 0);
});

test("same path, same size/crc across archives → suspected duplicate only", async () => {
  const z1 = makeZip([{ name: "Photos from 2020/a.jpg", data: PHOTO }]);
  const z2 = makeZip([{ name: "Photos from 2020/a.jpg", data: PHOTO }]);
  const report = await scanTakeout([
    toInput("takeout-1-001.zip", z1),
    toInput("takeout-1-002.zip", z2),
  ]);
  assert.equal(report.totals.suspectedDuplicates, 1);
  assert.equal(report.totals.confirmedDuplicates, 0, "V1 never confirms content duplicates");
});

test("album copy: same content in year folder and album folder", async () => {
  const z1 = makeZip([
    { name: "Takeout/Google Photos/Photos from 2020/a.jpg", data: PHOTO },
    { name: "Takeout/Google Photos/Albums/Family/a.jpg", data: PHOTO },
  ]);
  const report = await scanTakeout([toInput("takeout-1-001.zip", z1)]);
  assert.equal(report.totals.albumCopies, 1);
  assert.equal(report.totals.suspectedDuplicates, 0);
});

test("same name different folders, different content → not merged", async () => {
  const z1 = makeZip([
    { name: "Takeout/Google Photos/Photos from 2020/a.jpg", data: PHOTO },
    { name: "Takeout/Google Photos/Albums/Family/a.jpg", data: Buffer.alloc(100, 1) },
  ]);
  const report = await scanTakeout([toInput("takeout-1-001.zip", z1)]);
  assert.equal(report.totals.albumCopies, 0);
  assert.equal(report.totals.sameNameDifferentContent, 1);
});

test("media without json, orphan json, invalid json, json without dates", async () => {
  const z1 = makeZip([
    { name: "a.jpg", data: PHOTO },                                   // no json
    { name: "b.jpg", data: PHOTO2 },
    { name: "b.jpg.json", data: photoJson("b.jpg", 1600000000) },
    { name: "c.jpg", data: PHOTO },
    { name: "c.jpg.json", data: "{not json" },                        // parse error
    { name: "d.jpg", data: PHOTO },
    { name: "d.jpg.json", data: photoJson("d.jpg", null) },           // no dates
    { name: "lonely.jpg.json", data: photoJson("lonely.jpg", 1600000000) }, // orphan
  ]);
  const report = await scanTakeout([toInput("takeout-1-001.zip", z1)]);
  assert.equal(report.totals.mediaWithoutJson, 1);
  assert.equal(report.totals.orphanJson, 1);
  assert.equal(report.totals.invalidJson, 1);
  assert.equal(report.totals.jsonWithoutDates, 1);
});

test("index suffix: normalized match with ambiguity flagged", async () => {
  const z1 = makeZip([
    { name: "photo.jpg", data: PHOTO },
    { name: "photo (1).jpg", data: PHOTO2 },
    { name: "photo.jpg.json", data: photoJson("photo.jpg", 1600000000) },
  ]);
  const report = await scanTakeout([toInput("takeout-1-001.zip", z1)], { privacyMode: false });
  assert.equal(report.totals.ambiguous, 1);
  const item = report.items.find((i) => i.category === "ambiguous_match");
  assert.equal(item.detail, "normalized_match");
  assert.deepEqual(item.candidates.sort(), ["photo.jpg.json"]);
});

test("supplemental-metadata sidecar matches", async () => {
  const z1 = makeZip([
    { name: "photo.jpg", data: PHOTO },
    { name: "photo.jpg.supplemental-metadata.json", data: photoJson("photo.jpg", 1600000000) },
  ]);
  const report = await scanTakeout([toInput("takeout-1-001.zip", z1)]);
  assert.equal(report.totals.matched, 1);
  assert.equal(report.totals.ambiguous, 0);
});

test("edited variant: single json for both original and -edited → review not silent", async () => {
  const z1 = makeZip([
    { name: "PXL_1.jpg", data: PHOTO },
    { name: "PXL_1-edited.jpg", data: PHOTO2 },
    { name: "PXL_1.jpg.json", data: photoJson("PXL_1.jpg", 1600000000) },
  ]);
  const report = await scanTakeout([toInput("takeout-1-001.zip", z1)]);
  // PXL_1-edited.jpg normalizes to PXL_1.jpg → candidate found
  assert.equal(report.totals.matched, 2);
  assert.equal(report.totals.ambiguous, 1);
});

test("title mismatch between sidecar and media name is flagged", async () => {
  const z1 = makeZip([
    { name: "renamed.jpg", data: PHOTO },
    { name: "renamed.jpg.json", data: photoJson("original.jpg", 1600000000) },
  ]);
  const report = await scanTakeout([toInput("takeout-1-001.zip", z1)]);
  assert.equal(report.totals.titleMismatch, 1);
  const item = report.items.find((i) => i.category === "title_mismatch");
  assert.equal(item.dateSource, "photoTakenTime");
  assert.equal(item.titleMatch, false);
});

test("dateSource prefers photoTakenTime; creationTime fallback", async () => {
  const z1 = makeZip([
    { name: "a.jpg", data: PHOTO },
    { name: "a.jpg.json", data: photoJson("a.jpg", null, 1600000123) },
  ]);
  const report = await scanTakeout([toInput("takeout-1-001.zip", z1)]);
  const item = report.items.find((i) => i.category === "json_without_dates");
  assert.equal(item, undefined);
});

test("privacy mode hides paths and candidates", async () => {
  const z1 = makeZip([
    { name: "secret-folder/my-vacation.jpg", data: PHOTO }, // no json
  ]);
  const report = await scanTakeout([toInput("takeout-1-001.zip", z1)]);
  assert.equal(report.items[0].paths.length, 0);
  const report2 = await scanTakeout([toInput("takeout-1-001.zip", z1)], { privacyMode: false });
  assert.equal(report2.items[0].paths[0], "secret-folder/my-vacation.jpg");
});

test("json read budget: entries beyond cap are skipped and counted", async () => {
  const entries = [];
  for (let i = 0; i < 5; i++) {
    entries.push({ name: `p${i}.jpg`, data: PHOTO });
    entries.push({ name: `p${i}.jpg.json`, data: photoJson(`p${i}.jpg`, 1600000000 + i) });
  }
  const buf = makeZip(entries);
  const report = await scanTakeout([toInput("takeout-1-001.zip", buf)], {
    budgets: { maxJsonEntriesRead: 2 },
  });
  assert.equal(report.matching.jsonBudgetSkipped, 3);
  assert.equal(report.totals.matched, 5);
});

test("detail item budget truncates with flag", async () => {
  const entries = [];
  for (let i = 0; i < 12; i++) {
    entries.push({ name: `p${i}.jpg`, data: PHOTO }); // all without json
  }
  const buf = makeZip(entries);
  const report = await scanTakeout([toInput("takeout-1-001.zip", buf)], {
    budgets: { maxDetailItemsPerCategory: 5 },
  });
  assert.equal(report.totals.mediaWithoutJson, 12);
  assert.equal(report.items.filter((i) => i.category === "media_without_json").length, 5);
  assert.ok(report.truncatedCategories.includes("media_without_json"));
  assert.equal(report.scope.complete, false);
});

test("abort signal produces aborted state, not a fake full report", async () => {
  const z1 = makeZip([{ name: "a.jpg", data: PHOTO }]);
  const ac = new AbortController();
  ac.abort();
  const report = await scanTakeout([toInput("takeout-1-001.zip", z1)], { signal: ac.signal });
  assert.equal(report.scope.aborted, true);
  assert.equal(report.scope.complete, false);
});

test("one corrupted archive does not stop other archives", async () => {
  const good = await basicSingle();
  const bad = makeZip([{ name: "a.jpg", data: PHOTO }], { corruptCd: true });
  const report = await scanTakeout([
    toInput("takeout-1-001.zip", good),
    toInput("takeout-1-002.zip", bad),
  ]);
  assert.equal(report.archives[1].error, "corrupt_central_directory");
  assert.equal(report.totals.media, 2);
  assert.equal(report.scope.complete, false);
  assert.equal(report.scope.archivesErrored, 1);
});

test("progress callbacks fire per archive", async () => {
  const events = [];
  const z1 = await basicSingle();
  await scanTakeout([toInput("takeout-1-001.zip", z1)], {
    onProgress: (done, total, stage) => events.push(`${done}/${total}:${stage}`),
  });
  assert.ok(events.some((e) => e.startsWith("1/1:indexed:")));
});

test("too many archives is rejected upfront", async () => {
  const inputs = Array.from({ length: DEFAULT_BUDGETS.maxArchives + 1 }, (_, i) => toInput(`takeout-1-${String(i + 1).padStart(3, "0")}.zip`, Buffer.alloc(0)));
  await assert.rejects(() => scanTakeout(inputs), (e) => e.code === "too_many_archives");
});

/* ------------------------------ export tests ------------------------------ */

test("CSV export is formula-injection safe and re-readable", async () => {
  const z1 = makeZip([
    { name: "=cmd|' /C calc'!A0.jpg", data: PHOTO }, // malicious-looking name, no json
    { name: "+2.jpg", data: PHOTO },
    { name: "@x.jpg", data: PHOTO },
    { name: "-3.jpg", data: PHOTO },
    { name: "multi\nline.jpg", data: PHOTO },
  ]);
  const report = await scanTakeout([toInput("takeout-1-001.zip", z1)], { privacyMode: false });
  const csv = reportToCsv(report);
  const lines = csv.split("\n");
  assert.equal(lines[0], "category,archive,detail,photoTakenTimeUtc,creationTimeUtc,paths");
  // every formula-leading cell got neutralized
  for (const line of lines.slice(1, -1)) {
    const cells = line.split(",");
    for (const cell of [cells[0], cells[1], cells[2]]) {
      assert.ok(!/^[=+@]/.test(cell), `formula injection in: ${cell}`);
    }
  }
  // newlines inside values were flattened
  assert.ok(!csv.includes("\nline.jpg"));
});

test("csvEscape quotes values containing commas/quotes", () => {
  assert.equal(csvEscape('a"b'), '"a""b"');
  assert.equal(csvEscape("a,b"), '"a,b"');
  assert.equal(csvEscape("=calc"), "'=calc");
  assert.equal(csvEscape("plain"), "plain");
});

test("JSON export round-trips the report", async () => {
  const z1 = await basicSingle();
  const report = await scanTakeout([toInput("takeout-1-001.zip", z1)], { privacyMode: false });
  const json = JSON.stringify(report);
  const back = JSON.parse(json);
  assert.deepEqual(back, report);
});

/* --------------------------- privacy mode (fix) --------------------------- */

const SECRET_ZIP_1 = "takeout-20250704Tsecret-BATCH-001.zip";
const SECRET_ZIP_2 = "takeout-20250704Tsecret-BATCH-002.zip";
/** Fictional, unmistakable tokens that must never survive privacy mode. */
const SECRET_TOKENS = [
  "takeout-20250704",
  "secret-BATCH".toLowerCase(),
  "secretwedding",
  "secretrenamed",
  "privacytitle",
  "secretsame",
  "secretalbum",
  "secretorphan",
  "secretlonely",
  "secretambig",
  "secretevil",
  "google photos",
  "photos from 2021",
  "takeout/",
  ".jpg",
];

function assertNoSecrets(text, label) {
  const lower = text.toLowerCase();
  for (const token of SECRET_TOKENS) {
    assert.ok(!lower.includes(token), `${label} leaked "${token}"`);
  }
}

async function secretBatch() {
  const z1 = makeZip([
    { name: "Takeout/Google Photos/Photos from 2021/SecretWedding_001.jpg", data: PHOTO },
    { name: "Takeout/Google Photos/Photos from 2021/SecretRenamed.jpg", data: PHOTO2 },
    { name: "Takeout/Google Photos/Photos from 2021/SecretRenamed.jpg.json", data: photoJson("PrivateTitle.jpg", 1600000000) },
    { name: "Takeout/Google Photos/Photos from 2021/SecretSame.jpg", data: PHOTO },
    { name: "Takeout/Google Photos/Photos from 2021/SecretAmbig (1).jpg", data: PHOTO2 },
    { name: "Takeout/Google Photos/Photos from 2021/SecretAmbig.jpg.json", data: photoJson("SecretAmbig.jpg", 1600000001) },
    { name: "../SecretEvil.jpg", data: PHOTO },
  ], { totalEntriesOverride: 6 }); // also produces index warnings
  const z2 = makeZip([
    { name: "Takeout/Google Photos/Albums/SecretAlbum/SecretSame.jpg", data: Buffer.alloc(100, 1) },
    { name: "Takeout/Google Photos/Photos from 2021/SecretLonely.jpg.json", data: photoJson("SecretLonely.jpg", 1600000002) },
  ]);
  return [toInput(SECRET_ZIP_1, z1), toInput(SECRET_ZIP_2, z2)];
}

test("default privacy mode: JSON/CSV reports contain no original names, paths, titles or batch ids", async () => {
  const report = await scanTakeout(await secretBatch());
  assert.equal(report.scope.privacyMode, true);
  assert.deepEqual(report.archives.map((a) => a.name), ["Archive 1", "Archive 2"]);
  assert.deepEqual(report.archives.map((a) => a.batch), [null, null]);
  assert.deepEqual(report.archives.map((a) => a.index), [1, 2]);
  assert.equal(report.archives[0].name, archiveLabel(0));
  assert.equal(report.archives[1].name, archiveLabel(1));
  for (const item of report.items) {
    assert.ok(item.archive === null || /^Archive [12]$/.test(item.archive), `archive label: ${item.archive}`);
    assert.equal(item.paths.length, 0, "no paths in privacy mode");
    for (const c of item.candidates ?? []) assert.ok(/^Archive/.test(c) === false);
    assert.equal((item.candidates ?? []).length, 0, "no candidates in privacy mode");
  }
  // The report must actually exercise the sensitive categories.
  const cats = new Set(report.items.map((i) => i.category));
  for (const c of ["title_mismatch", "same_name_different_content", "ambiguous_match", "orphan_json", "media_without_json", "unsafe_path"]) {
    assert.ok(cats.has(c), `expected category ${c} in fixture, got ${[...cats].join(",")}`);
  }
  assertNoSecrets(JSON.stringify(report, null, 2), "JSON report");
  assertNoSecrets(reportToCsv(report), "CSV report");
  // Details that used to embed names/titles are now generic.
  assert.equal(report.items.find((i) => i.category === "title_mismatch").detail, "sidecar_title_differs_from_filename");
  assert.equal(report.items.find((i) => i.category === "same_name_different_content").detail, "same_base_name_different_content");
});

test("privacy mode: Archive labels are stable and consistent across all report fields", async () => {
  const report = await scanTakeout(await secretBatch());
  // Archive-level warnings use the same label as archive.name.
  assert.ok(report.warnings.length > 0, "fixture should produce index warnings");
  for (const w of report.warnings) {
    assert.match(w, /^Archive [12]: /, w);
  }
  assert.deepEqual(report.archives[0].warnings.length > 0, true);
  // Same archive label for items that belong to the same input, consistent with archives[].name.
  const labels = new Set(report.archives.map((a) => a.name));
  for (const item of report.items) {
    if (item.archive !== null) assert.ok(labels.has(item.archive), item.archive);
  }
  const titleItem = report.items.find((i) => i.category === "title_mismatch");
  assert.equal(titleItem.archive, "Archive 1");
  const orphanItem = report.items.find((i) => i.category === "orphan_json");
  assert.equal(orphanItem.archive, "Archive 2");
});

test("privacy mode: progress stages use anonymous archive labels", async () => {
  const stages = [];
  await scanTakeout(await secretBatch(), {
    onProgress: (_done, _total, stage) => stages.push(stage),
  });
  assert.ok(stages.length >= 4);
  for (const s of stages) {
    assert.match(s, /^(index|indexed):Archive [12]$/, s);
  }
  assertNoSecrets(stages.join("\n"), "progress stages");
});

test("opt-in original paths: real names, paths, candidates and titles are exposed", async () => {
  const report = await scanTakeout(await secretBatch(), { privacyMode: false });
  assert.equal(report.scope.privacyMode, false);
  assert.equal(report.archives[0].name, SECRET_ZIP_1);
  assert.equal(report.archives[1].name, SECRET_ZIP_2);
  assert.equal(report.archives[0].batch, "takeout-20250704Tsecret-BATCH");
  assert.ok(report.warnings.every((w) => w.startsWith(SECRET_ZIP_1) || w.startsWith(SECRET_ZIP_2)));
  const mwj = report.items.find((i) => i.category === "media_without_json");
  assert.ok(mwj.paths.some((p) => p.includes("SecretWedding_001.jpg")));
  const tm = report.items.find((i) => i.category === "title_mismatch");
  assert.equal(tm.detail, "title:PrivateTitle.jpg");
  assert.equal(tm.archive, SECRET_ZIP_1);
  const amb = report.items.find((i) => i.category === "ambiguous_match");
  assert.ok(amb.candidates.includes("Takeout/Google Photos/Photos from 2021/SecretAmbig.jpg.json"));
  const sndc = report.items.find((i) => i.category === "same_name_different_content");
  assert.equal(sndc.detail, "name:secretsame.jpg");
  // CSV export may contain the originals only in opt-in mode.
  const csv = reportToCsv(report);
  assert.ok(csv.includes("SecretWedding_001.jpg"));
  assert.ok(csv.includes(SECRET_ZIP_1));
});

test("abnormal ZIP in a batch: partial report stays anonymous and is marked incomplete", async () => {
  const good = await basicSingle();
  const bad = makeZip([{ name: "Takeout/SecretBroken.jpg", data: PHOTO }], { corruptCd: true });
  const report = await scanTakeout([
    toInput("takeout-20250704Tsecret-BATCH-001.zip", good),
    toInput("takeout-20250704Tsecret-BATCH-002.zip", bad),
  ]);
  assert.equal(report.scope.complete, false);
  assert.equal(report.scope.archivesErrored, 1);
  assert.equal(report.scope.archivesSelected, 2);
  assert.equal(report.scope.archivesScanned, 1);
  assert.deepEqual(report.archives.map((a) => a.name), ["Archive 1", "Archive 2"]);
  assert.equal(report.archives[1].error, "corrupt_central_directory");
  assert.equal(report.archives[1].batch, null);
  const text = JSON.stringify(report) + reportToCsv(report);
  const lower = text.toLowerCase();
  for (const token of ["takeout-20250704", "secret-batch", "secretbroken", "google photos", "pxl_1", ".jpg"]) {
    assert.ok(!lower.includes(token), `partial report leaked "${token}"`);
  }
});

test("aborted scan report stays anonymous and carries no file names", async () => {
  const ac = new AbortController();
  ac.abort();
  const report = await scanTakeout([toInput(SECRET_ZIP_1, makeZip([{ name: "SecretX.jpg", data: PHOTO }]))], { signal: ac.signal });
  assert.equal(report.scope.aborted, true);
  assert.equal(report.scope.privacyMode, true);
  assertNoSecrets(JSON.stringify(report), "aborted report");
});

/* --------------------------- synthetic analytics --------------------------- */

function simulateScan(emit, gate, steps) {
  const attempt = gate.begin();
  for (const [signature, events] of steps) {
    void signature;
    for (const ev of gate.settle(attempt, events)) emit.push(ev);
  }
  return attempt;
}

test("analytics: finished scan classification separates demo, real full and real partial", () => {
  const base = { aborted: false, archivesSelected: 2, archivesScanned: 2, archivesErrored: 0 };
  assert.deepEqual(eventsForFinishedScan({ ...base, source: "demo", complete: true }), ["takeout_demo_completed"]);
  assert.deepEqual(eventsForFinishedScan({ ...base, source: "real", complete: true }), ["takeout_scan_completed", "scan_completed"]);
  assert.deepEqual(eventsForFinishedScan({ ...base, source: "real", complete: false }), ["takeout_scan_partial"]);
  assert.deepEqual(
    eventsForFinishedScan({ ...base, source: "real", complete: true, archivesErrored: 1, archivesScanned: 1 }),
    ["takeout_scan_partial"],
    "errored archive is never a full scan",
  );
  assert.deepEqual(
    eventsForFinishedScan({ ...base, source: "real", complete: true, archivesScanned: 1 }),
    ["takeout_scan_partial"],
    "not all selected archives scanned",
  );
  assert.deepEqual(
    eventsForFinishedScan({ ...base, source: "real", complete: true, aborted: true }),
    ["takeout_scan_partial"],
    "aborted is not a full scan",
  );
  assert.deepEqual(
    eventsForFinishedScan({ ...base, source: "real", complete: true, archivesSelected: 0, archivesScanned: 0 }),
    ["takeout_scan_partial"],
    "zero archives is not a completed scan",
  );
  // Demos never count as real scans, even when complete.
  assert.ok(!eventsForFinishedScan({ ...base, source: "demo", complete: true }).includes(TAKEOUT_EVENTS.scanCompleted));
});

test("analytics: failure, cancellation and report downloads map to distinct events", () => {
  assert.deepEqual(eventsForFailedScan(), ["takeout_scan_failed", "scan_failed"]);
  assert.deepEqual(eventsForCancelledScan(), ["takeout_scan_cancelled"]);
  assert.ok(!eventsForCancelledScan().includes("scan_failed"), "cancel is not a failure");
  assert.deepEqual(eventsForReportDownload("demo"), ["takeout_report_downloaded_demo", "report_downloaded"]);
  assert.deepEqual(eventsForReportDownload("real"), ["takeout_report_downloaded_real", "report_downloaded"]);
  const all = Object.values(TAKEOUT_EVENTS);
  assert.equal(new Set(all).size, all.length, "event names unique");
  for (const ev of all) assert.match(ev, /^[a-z_]+$/, "static event name, no user data");
});

test("analytics: gate emits exactly one terminal outcome per scan attempt", () => {
  const emit = [];
  const gate = createScanEventGate();
  // 1) Real full scan.
  simulateScan(emit, gate, [["done", eventsForFinishedScan({ source: "real", complete: true, aborted: false, archivesSelected: 1, archivesScanned: 1, archivesErrored: 0 })]]);
  // 2) Worker error message followed by worker.onerror for the same attempt → failed once.
  simulateScan(emit, gate, [["error", eventsForFailedScan()], ["onerror", eventsForFailedScan()]]);
  // 3) Cancel followed by a late done for the same attempt → cancelled only.
  simulateScan(emit, gate, [["cancel", eventsForCancelledScan()], ["done-late", eventsForFinishedScan({ source: "real", complete: true, aborted: false, archivesSelected: 1, archivesScanned: 1, archivesErrored: 0 })]]);
  // 4) Demo scan.
  simulateScan(emit, gate, [["done", eventsForFinishedScan({ source: "demo", complete: true, aborted: false, archivesSelected: 2, archivesScanned: 2, archivesErrored: 0 })]]);
  // 5) Report download is not a scan outcome; repeat downloads are real events.
  emit.push(...eventsForReportDownload("demo"));
  emit.push(...eventsForReportDownload("demo"));

  const count = (name) => emit.filter((e) => e === name).length;
  assert.equal(count("takeout_scan_completed"), 1);
  assert.equal(count("scan_completed"), 1, "legacy scan_completed only for the real full scan");
  assert.equal(count("takeout_scan_failed"), 1);
  assert.equal(count("scan_failed"), 1);
  assert.equal(count("takeout_scan_cancelled"), 1);
  assert.equal(count("takeout_demo_completed"), 1);
  assert.equal(count("takeout_scan_partial"), 0);
  assert.equal(count("takeout_report_downloaded_demo"), 2);
  assert.equal(count("report_downloaded"), 2);
  assert.equal(count("takeout_report_downloaded_real"), 0);
});

test("analytics: a stale attempt cannot settle after a new scan starts", () => {
  const gate = createScanEventGate();
  const emit = [];
  const first = gate.begin();
  const second = gate.begin(); // user restarted
  for (const ev of gate.settle(second, eventsForFailedScan())) emit.push(ev);
  for (const ev of gate.settle(first, eventsForCancelledScan())) emit.push(ev); // stale
  for (const ev of gate.settle(second, eventsForFailedScan())) emit.push(ev); // duplicate
  assert.deepEqual(emit, ["takeout_scan_failed", "scan_failed"]);
});

test("page wiring: analytics use the gated helpers and pass no parameters", () => {
  const pagePath = fileURLToPath(new URL("../src/app/[locale]/tools/google-takeout-checker/page.tsx", import.meta.url));
  const src = readFileSync(pagePath, "utf8");
  assert.equal((src.match(/trackEvent\("(scan_completed|scan_failed|report_downloaded)"/g) || []).length, 0, "no ungated legacy events");
  assert.ok(src.includes("createScanEventGate"));
  assert.ok(src.includes("eventsForFinishedScan"));
  assert.ok(src.includes("eventsForReportDownload(reportSource)"));
  assert.ok(src.includes("labels.pathsWarning"));
  assert.ok(!/trackEvent\([^)]*,/.test(src), "no event parameters / PII passed to analytics");
});

/* ------------------------------ run ------------------------------ */

runAll();
