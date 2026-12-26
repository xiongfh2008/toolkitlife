/**
 * Read-only ZIP central directory indexer for Google Takeout archives.
 *
 * Design rules (V1):
 *  - NEVER decompresses media. Only the central directory is parsed; small
 *    JSON entries are inflated on demand by core.ts with hard output caps.
 *  - Never trusts header declarations blindly: local headers of entries we
 *    actually read are verified (signature + name match) before inflating,
 *    and inflated output is capped regardless of declared sizes.
 *  - Fails closed: encrypted entries, unsupported compression methods,
 *    multi-disk archives, duplicate entries and unsafe paths are reported,
 *    never guessed around.
 *
 * References: APPNOTE.TXT (PKWARE ZIP format), ZIP64 extensions.
 */

export interface BinarySource {
  readonly length: number;
  slice(start: number, end: number): Promise<Uint8Array>;
}

export type EntryCompression = "stored" | "deflate" | "unsupported";

export interface ZipEntry {
  name: string;
  /** True when the EFS flag says the name is UTF-8 (otherwise cp437-ish). */
  utf8: boolean;
  compression: EntryCompression;
  compressionMethod: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  /** General-purpose flags (bit 0 = encrypted, bit 3 = data descriptor…). */
  flags: number;
  encrypted: boolean;
  zip64: boolean;
}

export interface ZipIndexResult {
  entries: ZipEntry[];
  totalDeclaredEntries: number;
  zip64: boolean;
  /** EOCD disk numbers non-zero → spanned/multi-disk archive (unsupported). */
  multiDisk: boolean;
  warnings: string[];
  /** Central directory bytes consumed (for budgets). */
  centralDirectoryBytes: number;
}

export interface ZipIndexOptions {
  maxEntries?: number;          // default 100_000
  maxCentralDirectoryBytes?: number; // default 32 MB
}

export type ZipIndexError =
  | "not_zip"
  | "too_small"
  | "no_eocd"
  | "multi_disk"
  | "corrupt_central_directory"
  | "truncated_central_directory"
  | "too_many_entries"
  | "central_directory_too_large"
  | "zip64_unsupported_structure"
  // entry-level errors (thrown by inflateEntry)
  | "entry_encrypted"
  | "inflate_over_budget"
  | "truncated_entry"
  | "unsupported_compression";

const EOCD_SIG = 0x06054b50;
const EOCD64_SIG = 0x06064b50;
const EOCD64_LOCATOR_SIG = 0x07064b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

export class ZipIndexErrorEx extends Error {
  readonly code: ZipIndexError;
  constructor(code: ZipIndexError) {
    super(code);
    this.name = "ZipIndexError";
    this.code = code;
  }
}

function u16(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}
function u32(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}
function u64(b: Uint8Array, o: number): number {
  // Safe for sizes < 2^53; Takeout archives are far below that.
  const lo = (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  const hi = (b[o + 4] | (b[o + 5] << 8) | (b[o + 6] << 16) | (b[o + 7] << 24)) >>> 0;
  return lo + hi * 0x100000000;
}

/** cp437 → Unicode for the low 128 + common high bytes (approximate, flagged). */
function decodeCp437(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) {
    if (b < 0x80) out += String.fromCharCode(b);
    else out += "?" + b.toString(16) + "?"; // non-ASCII without EFS: keep visible, never guess
  }
  return out;
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/** Find EOCD by scanning backwards (max comment 64 KiB). */
async function findEocd(source: BinarySource): Promise<{ offset: number; buf: Uint8Array }> {
  if (source.length < 22) throw new ZipIndexErrorEx("too_small");
  const windowSize = Math.min(source.length, 22 + 0xffff);
  const start = source.length - windowSize;
  const buf = await source.slice(start, source.length);
  for (let i = buf.length - 22; i >= 0; i--) {
    if (u32(buf, i) === EOCD_SIG) return { offset: start + i, buf };
  }
  throw new ZipIndexErrorEx("no_eocd");
}

export async function indexZip(
  source: BinarySource,
  opts: ZipIndexOptions = {},
): Promise<ZipIndexResult> {
  const maxEntries = opts.maxEntries ?? 100_000;
  const maxCdBytes = opts.maxCentralDirectoryBytes ?? 32 * 1024 * 1024;
  const warnings: string[] = [];

  const eocd = await findEocd(source);
  const b = eocd.buf;
  const eocdOff = eocd.offset;
  const diskNo = u16(b, eocdOff + 4);
  const cdDisk = u16(b, eocdOff + 6);
  const declaredThisDisk = u16(b, eocdOff + 8);
  const declaredTotal = u16(b, eocdOff + 10);
  let cdSize = u32(b, eocdOff + 12);
  let cdOffset = u32(b, eocdOff + 16);

  const multiDisk = diskNo !== 0 || cdDisk !== 0;
  if (multiDisk) throw new ZipIndexErrorEx("multi_disk");
  if (declaredThisDisk !== declaredTotal) {
    warnings.push(`EOCD declares ${declaredTotal} total entries and ${declaredThisDisk} on this disk`);
  }

  let zip64 = false;
  let totalDeclared = declaredTotal;

  // ZIP64: markers or sentinel values in EOCD.
  if (cdSize === 0xffffffff || cdOffset === 0xffffffff || declaredTotal === 0xffff) {
    // ZIP64 EOCD locator sits 20 bytes before EOCD.
    if (eocd.offset >= 20) {
      const locBuf = await source.slice(eocd.offset - 20, eocd.offset);
      if (u32(locBuf, 0) === EOCD64_LOCATOR_SIG) {
        const eocd64Offset = u64(locBuf, 8);
        if (eocd64Offset + 56 > source.length) throw new ZipIndexErrorEx("zip64_unsupported_structure");
        const e64 = await source.slice(eocd64Offset, eocd64Offset + 56);
        if (u32(e64, 0) !== EOCD64_SIG) throw new ZipIndexErrorEx("zip64_unsupported_structure");
        const disk64 = u32(e64, 16);
        const cdDisk64 = u32(e64, 20);
        if (disk64 !== 0 || cdDisk64 !== 0) throw new ZipIndexErrorEx("multi_disk");
        totalDeclared = u64(e64, 32);
        cdSize = u64(e64, 40);
        cdOffset = u64(e64, 48);
        zip64 = true;
      } else {
        throw new ZipIndexErrorEx("zip64_unsupported_structure");
      }
    } else {
      throw new ZipIndexErrorEx("zip64_unsupported_structure");
    }
  }

  if (totalDeclared > maxEntries) throw new ZipIndexErrorEx("too_many_entries");
  if (cdSize > maxCdBytes) throw new ZipIndexErrorEx("central_directory_too_large");
  if (cdOffset + cdSize > source.length) {
    throw new ZipIndexErrorEx("truncated_central_directory");
  }

  const cd = await source.slice(cdOffset, cdOffset + cdSize);
  const entries: ZipEntry[] = [];
  let i = 0;
  while (i < cd.length) {
    if (u32(cd, i) !== CD_SIG) throw new ZipIndexErrorEx("corrupt_central_directory");
    if (i + 46 > cd.length) throw new ZipIndexErrorEx("corrupt_central_directory");
    const flags = u16(cd, i + 8);
    const method = u16(cd, i + 10);
    const crc = u32(cd, i + 16);
    let cSize = u32(cd, i + 20);
    let uSize = u32(cd, i + 24);
    const nameLen = u16(cd, i + 28);
    const extraLen = u16(cd, i + 30);
    const commentLen = u16(cd, i + 32);
    let lfhOffset = u32(cd, i + 42);
    const nameStart = i + 46;
    if (nameStart + nameLen + extraLen + commentLen > cd.length) {
      throw new ZipIndexErrorEx("corrupt_central_directory");
    }
    const nameBytes = cd.slice(nameStart, nameStart + nameLen);
    const efs = (flags & 0x800) !== 0;
    const name = efs ? decodeUtf8(nameBytes) : decodeCp437(nameBytes);

    let entryZip64 = false;
    // Parse extra field for ZIP64 (header id 0x0001) sizes/offset.
    if (cSize === 0xffffffff || uSize === 0xffffffff || lfhOffset === 0xffffffff) {
      const extraEnd = nameStart + nameLen + extraLen;
      let p = nameStart + nameLen;
      while (p + 4 <= extraEnd) {
        const id = u16(cd, p);
        const sz = u16(cd, p + 2);
        if (id === 0x0001) {
          let q = p + 4;
          if (uSize === 0xffffffff && q + 8 <= p + 4 + sz) {
            uSize = u64(cd, q);
            q += 8;
            entryZip64 = true;
          }
          if (cSize === 0xffffffff && q + 8 <= p + 4 + sz) {
            cSize = u64(cd, q);
            q += 8;
            entryZip64 = true;
          }
          if (lfhOffset === 0xffffffff && q + 8 <= p + 4 + sz) {
            lfhOffset = u64(cd, q);
            entryZip64 = true;
          }
          break;
        }
        p += 4 + sz;
      }
    }

    entries.push({
      name,
      utf8: efs,
      compression: method === 0 ? "stored" : method === 8 ? "deflate" : "unsupported",
      compressionMethod: method,
      crc32: crc,
      compressedSize: cSize,
      uncompressedSize: uSize,
      localHeaderOffset: lfhOffset,
      flags,
      encrypted: (flags & 0x1) !== 0,
      zip64: entryZip64,
    });
    i = nameStart + nameLen + extraLen + commentLen;
  }

  if (entries.length !== totalDeclared) {
    warnings.push(`central directory declares ${totalDeclared} entries but contains ${entries.length}`);
  }

  return {
    entries,
    totalDeclaredEntries: totalDeclared,
    zip64,
    multiDisk: false,
    warnings,
    centralDirectoryBytes: cdSize,
  };
}

/** Read the local file header of an entry and verify it matches the CD record. */
export async function verifyLocalHeader(
  source: BinarySource,
  entry: ZipEntry,
): Promise<{ ok: boolean; reason: string | null; dataOffset: number }> {
  if (entry.localHeaderOffset + 30 > source.length) {
    return { ok: false, reason: "local_header_out_of_range", dataOffset: 0 };
  }
  const h = await source.slice(entry.localHeaderOffset, entry.localHeaderOffset + 30);
  if (u32(h, 0) !== LFH_SIG) return { ok: false, reason: "bad_local_signature", dataOffset: 0 };
  const nameLen = u16(h, 26);
  const extraLen = u16(h, 28);
  const nameStart = entry.localHeaderOffset + 30;
  if (nameStart + nameLen > source.length) {
    return { ok: false, reason: "local_name_out_of_range", dataOffset: 0 };
  }
  const nameBytes = await source.slice(nameStart, nameStart + nameLen);
  const name = entry.utf8 ? decodeUtf8(nameBytes) : decodeCp437(nameBytes);
  if (name !== entry.name) return { ok: false, reason: "local_name_mismatch", dataOffset: 0 };
  return { ok: true, reason: null, dataOffset: nameStart + nameLen + extraLen };
}

/* --------------------------- inflate with cap --------------------------- */

/**
 * Inflate a deflate-raw or stored entry with a hard output cap.
 * Throws TakeoutScanError("inflate_over_budget") when the declared entry
 * inflates past cap (zip bomb / wrong declaration) — output is discarded.
 */
export async function inflateEntry(
  source: BinarySource,
  entry: ZipEntry,
  verifiedDataOffset: number,
  maxOutputBytes: number,
): Promise<Uint8Array> {
  if (entry.encrypted) throw new ZipIndexErrorEx("entry_encrypted");
  if (entry.uncompressedSize > maxOutputBytes) throw new ZipIndexErrorEx("inflate_over_budget");
  const end = verifiedDataOffset + entry.compressedSize;
  if (end > source.length) throw new ZipIndexErrorEx("truncated_entry");
  const compressed = await source.slice(verifiedDataOffset, end);

  if (entry.compression === "stored") {
    if (compressed.length > maxOutputBytes) throw new ZipIndexErrorEx("inflate_over_budget");
    return compressed;
  }
  if (entry.compression !== "deflate") throw new ZipIndexErrorEx("unsupported_compression");

  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([compressed as BlobPart]).stream().pipeThrough(ds);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.length;
      if (total > maxOutputBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new ZipIndexErrorEx("inflate_over_budget");
      }
      chunks.push(value);
    }
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/* ------------------------------ CRC32 ------------------------------ */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32Of(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Verify an inflated JSON entry's CRC matches the central directory record. */
export function verifyCrc(entry: ZipEntry, data: Uint8Array): boolean {
  return crc32Of(data) === entry.crc32;
}
