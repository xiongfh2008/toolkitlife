/**
 * Builds synthetic demo Takeout archives in the browser (stored ZIPs only).
 * Lets visitors try the scanner without uploading anything real. The demos
 * deliberately include the anomaly classes the tool reports on.
 */

function crc32Table(): Uint32Array {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
}
const TABLE = crc32Table();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface DemoEntry {
  name: string;
  data: Uint8Array;
}

function u16(v: number): Uint8Array {
  return new Uint8Array([v & 0xff, (v >>> 8) & 0xff]);
}
function u32(v: number): Uint8Array {
  return new Uint8Array([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Build a stored-only ZIP (no compression — demo data is tiny). */
export function buildStoredZip(entries: DemoEntry[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const crc = crc32(e.data);
    const lfh = concat([
      u32(0x04034b50), u16(45), u16(0x800), u16(0), u16(0), u16(0),
      u32(crc), u32(e.data.length), u32(e.data.length),
      u16(name.length), u16(0), name, e.data,
    ]);
    locals.push(lfh);
    const cd = concat([
      u32(0x02014b50), u16(45), u16(45), u16(0x800), u16(0), u16(0), u16(0),
      u32(crc), u32(e.data.length), u32(e.data.length),
      u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0),
      u32(offset), name,
    ]);
    centrals.push(cd);
    offset += lfh.length;
  }
  const cdBytes = concat(centrals);
  const eocd = concat([
    u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length),
    u32(cdBytes.length), u32(offset), u16(0),
  ]);
  return concat([...locals, cdBytes, eocd]);
}

function jpgBlob(seed: number, size = 2048): Uint8Array {
  const data = new Uint8Array(size);
  let x = seed;
  for (let i = 0; i < size; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    data[i] = x & 0xff;
  }
  data[0] = 0xff; data[1] = 0xd8; // JPEG SOI marker for realism
  data[size - 2] = 0xff; data[size - 1] = 0xd9; // EOI
  return data;
}

function sidecar(title: string, taken: number | null, created?: number): Uint8Array {
  const obj: Record<string, unknown> = { title };
  if (taken !== null) obj["photoTakenTime"] = { timestamp: String(taken), formatted: "demo" };
  if (created) obj["creationTime"] = { timestamp: String(created), formatted: "demo" };
  return new TextEncoder().encode(JSON.stringify(obj, null, 1));
}

function demoEntries(): DemoEntry[][] {
  const base = 1600000000;
  // Archive -001: two matched pairs, one media without JSON.
  const a1: DemoEntry[] = [
    { name: "Takeout/Google Photos/Photos from 2020/PXL_001.jpg", data: jpgBlob(1) },
    { name: "Takeout/Google Photos/Photos from 2020/PXL_001.jpg.json", data: sidecar("PXL_001.jpg", base) },
    { name: "Takeout/Google Photos/Photos from 2020/PXL_002.jpg", data: jpgBlob(2) },
    { name: "Takeout/Google Photos/Photos from 2020/PXL_002.jpg.json", data: sidecar("PXL_002.jpg", base + 60) },
    { name: "Takeout/Google Photos/Photos from 2020/PXL_003.jpg", data: jpgBlob(3) }, // no sidecar
  ];
  // Archive -003 (skips -002 on purpose): cross-package sidecar, album copy, orphan JSON.
  const a3: DemoEntry[] = [
    { name: "Takeout/Google Photos/Photos from 2020/PXL_003.jpg.json", data: sidecar("PXL_003.jpg", base + 120) }, // sidecar lives in a different archive than its photo

    { name: "Takeout/Google Photos/Photos from 2019/PXL_001.jpg", data: jpgBlob(1) }, // album/year copy of -001 media
    { name: "Takeout/Google Photos/Albums/Family/PXL_001.jpg", data: jpgBlob(1) },
    { name: "Takeout/Google Photos/Photos from 2019/IMG_0001 (1).jpg", data: jpgBlob(4) },
    { name: "Takeout/Google Photos/Photos from 2019/IMG_0001.jpg.json", data: sidecar("IMG_0001.jpg", base + 5) }, // ambiguous
    { name: "Takeout/Google Photos/Photos from 2019/VID_1.mp4", data: jpgBlob(5, 1024) },
    { name: "orphan.json", data: sidecar("never.jpg", base) }, // orphan sidecar
  ];
  return [a1, a3];
}

export interface DemoArchive {
  name: string;
  blob: Blob;
}

export function buildDemoArchives(): DemoArchive[] {
  const [a1, a3] = demoEntries() as DemoEntry[][];
  return [
    { name: "takeout-demo-20240101T000000Z-001.zip", blob: new Blob([buildStoredZip(a1) as BlobPart], { type: "application/zip" }) },
    { name: "takeout-demo-20240101T000000Z-003.zip", blob: new Blob([buildStoredZip(a3) as BlobPart], { type: "application/zip" }) },
  ];
}
