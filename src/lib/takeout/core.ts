/**
 * Google Takeout ZIP scan — matching and report logic. Pure TypeScript.
 *
 * Scope (V1, deliberately narrow and honest):
 *  - Reads only ZIP central directories plus small JSON sidecar entries.
 *  - Never decompresses media, never hashes media content, never modifies
 *    anything. "Confirmed duplicate" is therefore NOT reported; identical
 *    name+size+CRC across entries is "suspected duplicate" only.
 *  - Ambiguous matches (index suffixes, edited variants) surface as review
 *    items with candidate lists instead of silent auto-pairing.
 */

import {
  indexZip,
  inflateEntry,
  verifyCrc,
  verifyLocalHeader,
  ZipIndexErrorEx,
  type BinarySource,
  type ZipEntry,
} from "./zip-index.ts";

/* ------------------------------ constants ------------------------------ */

export const MEDIA_EXTENSIONS = new Set([
  "jpg", "jpeg", "png", "heic", "heif", "webp", "gif", "bmp", "tif", "tiff",
  "mp4", "mov", "avi", "mts", "m2ts", "m4v", "3gp", "wmv", "flv", "mkv", "webm",
]);

export const DEFAULT_BUDGETS = {
  maxArchives: 50,
  maxEntriesPerArchive: 100_000,
  maxJsonEntriesRead: 2000,
  maxSingleJsonBytes: 2 * 1024 * 1024,
  maxTotalJsonBytes: 64 * 1024 * 1024,
  maxDetailItemsPerCategory: 500,
} as const;

export type Budgets = Partial<typeof DEFAULT_BUDGETS>;

/* --------------------------- archive naming --------------------------- */

const ARCHIVE_INDEX_RE = /-(\d+)\.zip$/i;
/** Browser rename for re-downloaded duplicates: "...-001 (1).zip". */
const ARCHIVE_INDEX_DUP_RE = /-(\d+)\s*\(\d+\)\.zip$/i;

export interface ArchiveId {
  batch: string | null;
  index: number | null;
}

export function parseArchiveName(name: string): ArchiveId {
  const m = ARCHIVE_INDEX_RE.exec(name);
  if (m) {
    const idxStart = name.length - m[0].length + 1;
    return { batch: name.slice(0, idxStart - 1), index: parseInt(m[1], 10) };
  }
  const d = ARCHIVE_INDEX_DUP_RE.exec(name);
  if (d) {
    const idxStart = name.length - d[0].length + 1;
    return { batch: name.slice(0, idxStart - 1), index: parseInt(d[1], 10) };
  }
  return { batch: null, index: null };
}

/**
 * Stable anonymous label for a selected archive in privacy mode.
 * Every report field (archives, items, warnings, CSV/JSON export) uses the
 * same label for the same input, and the original file name never appears.
 */
export function archiveLabel(inputIndex: number): string {
  return `Archive ${inputIndex + 1}`;
}

/* ------------------------------ path helpers ------------------------------ */

function splitPath(name: string): { dir: string; base: string; ext: string } {
  const slash = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  const dir = slash >= 0 ? name.slice(0, slash) : "";
  const base = slash >= 0 ? name.slice(slash + 1) : name;
  const dot = base.lastIndexOf(".");
  const ext = dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";
  return { dir, base, ext };
}

const INDEX_SUFFIX_RE = /\s*\((\d+)\)(\.[a-z0-9]+)$/i;
const EDITED_RE = /-edited(\.[a-z0-9]+)$/i;

/**
 * Normalization forms of a media base name for sidecar matching:
 * exact → without " (n)" index suffix → without "-edited" → without both.
 * Only used to LIST candidates; every non-exact match is flagged for review.
 */
function normalForms(base: string): string[] {
  const out = [base.toLowerCase()];
  const idx = INDEX_SUFFIX_RE.exec(base);
  let noIdx = base;
  if (idx) noIdx = base.slice(0, idx.index) + idx[2];
  const noEdited = EDITED_RE.test(noIdx) ? noIdx.replace(EDITED_RE, "$1") : noIdx;
  for (const f of [noIdx, noEdited]) {
    const lower = f.toLowerCase();
    if (!out.includes(lower)) out.push(lower);
  }
  return out;
}

function isUnsafePath(name: string): boolean {
  if (/[\u0000-\u001f\u007f]/.test(name)) return true;
  if (name.includes("../") || name.includes("..\\") || /^[a-zA-Z]:/.test(name)) return true;
  return false;
}

export function isMediaEntry(name: string): boolean {
  return MEDIA_EXTENSIONS.has(splitPath(name).ext);
}

export function isJsonEntry(name: string): boolean {
  return splitPath(name).base.toLowerCase().endsWith(".json");
}

/* ------------------------------ scan types ------------------------------ */

export type ScanErrorCode =
  | "not_zip" | "too_small" | "no_eocd" | "multi_disk"
  | "corrupt_central_directory" | "truncated_central_directory"
  | "too_many_entries" | "central_directory_too_large"
  | "zip64_unsupported_structure" | "entry_encrypted"
  | "inflate_over_budget" | "unsupported_compression"
  | "truncated_entry" | "local_header_out_of_range"
  | "bad_local_signature" | "local_name_out_of_range" | "local_name_mismatch"
  | "too_many_archives" | "aborted" | "unknown_error";

export interface ArchiveReport {
  name: string;
  index: number | null;
  batch: string | null;
  entryCount: number;
  mediaCount: number;
  jsonCount: number;
  zip64: boolean;
  error: ScanErrorCode | null;
  warnings: string[];
}

export type ItemCategory =
  | "media_without_json"
  | "orphan_json"
  | "invalid_json"
  | "json_without_dates"
  | "ambiguous_match"
  | "title_mismatch"
  | "suspected_duplicate"
  | "album_copy"
  | "same_name_different_content"
  | "path_conflict"
  | "duplicate_entry"
  | "unsafe_path"
  | "encrypted_entry"
  | "unsupported_entry";

export interface ReportItem {
  category: ItemCategory;
  archive: string | null;
  detail?: string;
  /** Display paths; empty in privacy mode. */
  paths: string[];
  candidates?: string[];
  /** Parsed dates when a JSON sidecar was read (epoch seconds, UTC). */
  photoTakenTime?: number | null;
  creationTime?: number | null;
  dateSource?: "photoTakenTime" | "creationTime" | "none";
  titleMatch?: boolean | null;
}

export interface TakeoutReport {
  scope: {
    archivesSelected: number;
    archivesScanned: number;
    archivesErrored: number;
    complete: boolean;
    aborted: boolean;
    privacyMode: boolean;
  };
  archives: ArchiveReport[];
  archiveNumbers: {
    recognized: number[];
    missingInRange: number[];
    duplicatedNumbers: number[];
  };
  matching: {
    exact: number;
    normalized: number;
    crossArchive: number;
    jsonBudgetSkipped: number;
  };
  totals: {
    media: number;
    json: number;
    matched: number;
    mediaWithoutJson: number;
    orphanJson: number;
    invalidJson: number;
    jsonWithoutDates: number;
    ambiguous: number;
    titleMismatch: number;
    suspectedDuplicates: number;
    albumCopies: number;
    sameNameDifferentContent: number;
    pathConflicts: number;
    duplicateEntries: number;
    unsafePaths: number;
    encryptedEntries: number;
    unsupportedEntries: number;
    /** Always 0 in V1: media content is never read, so duplicates cannot be confirmed. */
    confirmedDuplicates: 0;
  };
  items: ReportItem[];
  truncatedCategories: ItemCategory[];
  warnings: string[];
}

export interface ScanInput {
  name: string;
  source: BinarySource;
}

export interface ScanOptions {
  budgets?: Budgets;
  privacyMode?: boolean;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, stage: string) => void;
}

export class TakeoutScanError extends Error {
  readonly code: ScanErrorCode;
  constructor(code: ScanErrorCode) {
    super(code);
    this.name = "TakeoutScanError";
    this.code = code;
  }
}

/* ------------------------------ JSON sidecar ------------------------------ */

export interface SidecarData {
  title: string | null;
  photoTakenTime: number | null;
  creationTime: number | null;
  parseError: string | null;
}

function parseSidecar(jsonText: string): SidecarData {
  const out: SidecarData = { title: null, photoTakenTime: null, creationTime: null, parseError: null };
  let data: unknown;
  try {
    data = JSON.parse(jsonText);
  } catch {
    out.parseError = "json_parse_error";
    return out;
  }
  if (typeof data !== "object" || data === null) {
    out.parseError = "json_not_object";
    return out;
  }
  const obj = data as Record<string, unknown>;
  out.title = typeof obj["title"] === "string" ? obj["title"] : null;
  const readTs = (key: string): number | null => {
    const grp = obj[key] as Record<string, unknown> | undefined;
    if (!grp || typeof grp !== "object") return null;
    const ts = grp["timestamp"];
    if (typeof ts === "string" || typeof ts === "number") {
      const n = Number(ts);
      if (Number.isFinite(n) && n > 0) return n;
    }
    return null;
  };
  out.photoTakenTime = readTs("photoTakenTime");
  out.creationTime = readTs("creationTime");
  return out;
}

/* ------------------------------ main scan ------------------------------ */

interface MediaRecord {
  archive: number;
  name: string;
  size: number;
  crc: number;
}

interface JsonRecord {
  archive: number;
  name: string;
  entry: ZipEntry;
}

export async function scanTakeout(inputs: ScanInput[], options: ScanOptions = {}): Promise<TakeoutReport> {
  try {
    return await scanTakeoutInternal(inputs, options);
  } catch (e) {
    // An aborted scan must surface as a partial report, never as a green pass.
    if (e instanceof TakeoutScanError && e.code === "aborted") {
      return {
        scope: {
          archivesSelected: inputs.length,
          archivesScanned: 0,
          archivesErrored: inputs.length,
          complete: false,
          aborted: true,
          privacyMode: options.privacyMode ?? true,
        },
        archives: [],
        archiveNumbers: { recognized: [], missingInRange: [], duplicatedNumbers: [] },
        matching: { exact: 0, normalized: 0, crossArchive: 0, jsonBudgetSkipped: 0 },
        totals: {
          media: 0, json: 0, matched: 0, mediaWithoutJson: 0, orphanJson: 0,
          invalidJson: 0, jsonWithoutDates: 0, ambiguous: 0, titleMismatch: 0,
          suspectedDuplicates: 0, albumCopies: 0, sameNameDifferentContent: 0,
          pathConflicts: 0, duplicateEntries: 0, unsafePaths: 0, encryptedEntries: 0,
          unsupportedEntries: 0, confirmedDuplicates: 0,
        },
        items: [],
        truncatedCategories: [],
        warnings: ["scan aborted by user"],
      };
    }
    throw e;
  }
}

async function scanTakeoutInternal(inputs: ScanInput[], options: ScanOptions = {}): Promise<TakeoutReport> {
  const budgets = { ...DEFAULT_BUDGETS, ...options.budgets };
  const privacyMode = options.privacyMode ?? true;
  const signal = options.signal;
  const progress = options.onProgress ?? (() => {});

  if (inputs.length > budgets.maxArchives) {
    throw new TakeoutScanError("too_many_archives");
  }
  const check = () => {
    if (signal?.aborted) throw new TakeoutScanError("aborted");
  };

  const archives: ArchiveReport[] = [];
  const warnings: string[] = [];
  const mediaRecords: MediaRecord[] = [];
  const jsonRecords: JsonRecord[] = [];
  const items: ReportItem[] = [];
  const truncatedCategories = new Set<ItemCategory>();
  const counts = new Map<ItemCategory, number>();
  const bump = (cat: ItemCategory): number => {
    const n = (counts.get(cat) ?? 0) + 1;
    counts.set(cat, n);
    return n;
  };
  const pushItem = (category: ItemCategory, paths: string[], archive: string | null, extra: Partial<ReportItem> = {}): void => {
    const n = bump(category);
    if (n <= budgets.maxDetailItemsPerCategory) {
      items.push({
        category,
        archive,
        paths: privacyMode ? [] : paths,
        ...extra,
        ...(extra.candidates && privacyMode ? { candidates: [] } : {}),
      });
    } else {
      truncatedCategories.add(category);
    }
  };

  /* ---- pass 1: index every archive, collect media + json records ---- */

  let done = 0;
  for (let inputIndex = 0; inputIndex < inputs.length; inputIndex++) {
    check();
    const input = inputs[inputIndex];
    const id = parseArchiveName(input.name);
    // Privacy mode (default): replace the real file name with a stable
    // "Archive N" label everywhere, and drop the batch identifier.
    const label = privacyMode ? archiveLabel(inputIndex) : input.name;
    const report: ArchiveReport = {
      name: label,
      index: id.index,
      batch: privacyMode ? null : id.batch,
      entryCount: 0,
      mediaCount: 0,
      jsonCount: 0,
      zip64: false,
      error: null,
      warnings: [],
    };
    try {
      progress(done, inputs.length, `index:${label}`);
      const result = await indexZip(input.source, { maxEntries: budgets.maxEntriesPerArchive });
      report.entryCount = result.entries.length;
      report.zip64 = result.zip64 || result.entries.some((e) => e.zip64);
      report.warnings = result.warnings;
      warnings.push(...result.warnings.map((w) => `${label}: ${w}`));

      const seenNames = new Map<string, number>();
      for (const entry of result.entries) {
        if (isUnsafePath(entry.name)) {
          pushItem("unsafe_path", [entry.name], label);
        }
        const n = seenNames.get(entry.name) ?? 0;
        seenNames.set(entry.name, n + 1);
        if (n === 1) {
          pushItem("duplicate_entry", [entry.name], label);
        }
        if (entry.encrypted) {
          pushItem("encrypted_entry", [entry.name], label);
          continue;
        }
        if (isJsonEntry(entry.name)) {
          report.jsonCount++;
          const base = splitPath(entry.name).base.toLowerCase();
          if (base === ".json") {
            pushItem("invalid_json", [entry.name], label, { detail: "empty_base" });
            continue;
          }
          jsonRecords.push({ archive: inputIndex, name: entry.name, entry });
        } else if (isMediaEntry(entry.name)) {
          report.mediaCount++;
          mediaRecords.push({
            archive: inputIndex,
            name: entry.name,
            size: entry.compressedSize,
            crc: entry.crc32,
          });
        } else if (entry.compression === "unsupported") {
          pushItem("unsupported_entry", [entry.name], label);
        }
        // other files (archive_metadata.csv, html) are ignored silently
      }
    } catch (e) {
      if (e instanceof TakeoutScanError && e.code === "aborted") throw e;
      const code = e instanceof ZipIndexErrorEx ? (e.code as ScanErrorCode) : "unknown_error";
      report.error = code;
      archives.push(report);
      done++;
      progress(done, inputs.length, `error:${label}`);
      continue;
    }
    archives.push(report);
    done++;
    progress(done, inputs.length, `indexed:${label}`);
  }

  /* ---- archive numbering analysis ---- */

  const withIndex = archives.filter((a) => a.index !== null && !a.error);
  const seenIdx = new Map<number, number>();
  for (const a of withIndex) {
    seenIdx.set(a.index!, (seenIdx.get(a.index!) ?? 0) + 1);
  }
  const duplicatedNumbers = [...seenIdx.entries()].filter(([, n]) => n > 1).map(([i]) => i).sort((a, b) => a - b);
  const uniqueIdx = [...seenIdx.keys()].sort((a, b) => a - b);
  const missingInRange: number[] = [];
  for (let i = 0; i < uniqueIdx.length - 1; i++) {
    for (let n = uniqueIdx[i] + 1; n < uniqueIdx[i + 1]; n++) missingInRange.push(n);
  }

  /* ---- pass 2: match JSON sidecars to media ---- */

  const mediaByDir = new Map<string, Map<string, MediaRecord[]>>();
  for (const m of mediaRecords) {
    const { dir, base } = splitPath(m.name);
    let byBase = mediaByDir.get(dir);
    if (!byBase) {
      byBase = new Map();
      mediaByDir.set(dir, byBase);
    }
    const arr = byBase.get(base) ?? [];
    arr.push(m);
    byBase.set(base, arr);
  }
  const jsonByPath = new Map<string, JsonRecord[]>();
  for (const j of jsonRecords) {
    const key = j.name.toLowerCase();
    const arr = jsonByPath.get(key) ?? [];
    arr.push(j);
    jsonByPath.set(key, arr);
  }

  const candidateJsonForMedia = (dir: string, mediaBase: string): JsonRecord[] => {
    const dirPrefix = dir ? dir.toLowerCase() + "/" : "";
    const seen = new Set<string>();
    const cands: JsonRecord[] = [];
    const push = (jsonName: string): void => {
      for (const r of jsonByPath.get(dirPrefix + jsonName) ?? []) {
        const key = `${r.archive}:${r.name}`;
        if (!seen.has(key)) {
          seen.add(key);
          cands.push(r);
        }
      }
    };
    for (const form of normalForms(mediaBase)) {
      push(form + ".json");
      push(form + ".supplemental-metadata.json");
    }
    return cands;
  };

  const matchedJson = new Set<JsonRecord>();
  let matchedExact = 0;
  let matchedNormalized = 0;
  let matchedCrossArchive = 0;
  let jsonBudgetSkipped = 0;
  let jsonReadCount = 0;
  let jsonReadBytes = 0;
  const sidecars = new Map<string, SidecarData>();

  for (const m of mediaRecords) {
    check();
    const { dir, base } = splitPath(m.name);
    const dirPrefix = dir ? dir + "/" : "";
    const cands = candidateJsonForMedia(dir, base);
    const lowerExact1 = (dirPrefix + base + ".json").toLowerCase();
    const lowerExact2 = (dirPrefix + base + ".supplemental-metadata.json").toLowerCase();
    const exact = cands.filter((c) => {
      const lower = c.name.toLowerCase();
      return lower === lowerExact1 || lower === lowerExact2;
    });
    const normalized = cands.filter((c) => !exact.includes(c));
    const archiveTag = archives[m.archive]?.name ?? null;

    if (cands.length === 0) {
      pushItem("media_without_json", [m.name], archiveTag);
      continue;
    }
    if (exact.length > 1 || (exact.length === 0 && normalized.length > 1)) {
      pushItem("ambiguous_match", [m.name], archiveTag, {
        candidates: cands.map((c) => c.name),
        detail: exact.length > 1 ? "multiple_exact_sidecars" : "multiple_normalized_candidates",
      });
    } else if (exact.length === 0) {
      // Matched only after stripping the " (n)" index suffix: the sidecar may
      // belong to the base media — needs review, never silently paired.
      pushItem("ambiguous_match", [m.name], archiveTag, {
        candidates: cands.map((c) => c.name),
        detail: "normalized_match",
      });
    }
    const chosen = exact[0] ?? normalized[0];
    if (exact.length > 0) matchedExact++;
    else matchedNormalized++;
    if (chosen.archive !== m.archive) matchedCrossArchive++;
    matchedJson.add(chosen);

    const key = `${chosen.archive}:${chosen.name}`;
    let side = sidecars.get(key);
    if (!side) {
      if (jsonReadCount >= budgets.maxJsonEntriesRead || jsonReadBytes >= budgets.maxTotalJsonBytes) {
        jsonBudgetSkipped++;
        side = { title: null, photoTakenTime: null, creationTime: null, parseError: "budget_exceeded" };
      } else {
        side = await readSidecar(inputs[chosen.archive], chosen, budgets.maxSingleJsonBytes);
        if (side.parseError === "budget_exceeded") {
          jsonBudgetSkipped++;
        } else {
          jsonReadCount++;
          jsonReadBytes += chosen.entry.uncompressedSize;
        }
      }
      sidecars.set(key, side);
    }

    if (side.parseError && side.parseError !== "budget_exceeded") {
      pushItem("invalid_json", [chosen.name], archives[chosen.archive]?.name ?? null, { detail: side.parseError });
    } else if (side.parseError === "budget_exceeded") {
      // aggregated in matching.jsonBudgetSkipped
    } else if (side.photoTakenTime === null && side.creationTime === null) {
      pushItem("json_without_dates", [chosen.name], archives[chosen.archive]?.name ?? null);
    } else if (side.title !== null && side.title.toLowerCase() !== base.toLowerCase()) {
      pushItem("title_mismatch", [m.name, chosen.name], archiveTag, {
        photoTakenTime: side.photoTakenTime,
        creationTime: side.creationTime,
        dateSource: side.photoTakenTime !== null ? "photoTakenTime" : "creationTime",
        titleMatch: false,
        detail: privacyMode ? "sidecar_title_differs_from_filename" : `title:${side.title}`,
      });
    }
    // happy-path matches are the norm and produce no per-item entry
  }

  // orphan JSONs
  for (const j of jsonRecords) {
    if (!matchedJson.has(j)) {
      const { dir, base } = splitPath(j.name);
      const mediaBases = new Set((mediaByDir.get(dir) ?? new Map()).keys());
      // strip .json / .supplemental-metadata.json from the json base to compare
      const stem = base.toLowerCase().endsWith(".supplemental-metadata.json")
        ? base.slice(0, -".supplemental-metadata.json".length)
        : base.slice(0, -".json".length);
      const stemForms = new Set(normalForms(stem));
      const candidates = [...mediaBases].filter((mb) => {
        const forms = normalForms(mb);
        return forms.some((f) => stemForms.has(f));
      });
      pushItem("orphan_json", [j.name], archives[j.archive]?.name ?? null, {
        candidates,
        detail: candidates.length > 0 ? "candidate_media_present" : "no_candidate_media",
      });
    }
  }

  /* ---- pass 3: duplicates, album copies, conflicts ---- */

  const byContent = new Map<string, MediaRecord[]>();
  for (const m of mediaRecords) {
    const base = splitPath(m.name).base.toLowerCase();
    const key = `${base}|${m.size}|${m.crc}`;
    const arr = byContent.get(key) ?? [];
    arr.push(m);
    byContent.set(key, arr);
  }
  const byBaseName = new Map<string, MediaRecord[]>();
  for (const m of mediaRecords) {
    const base = splitPath(m.name).base.toLowerCase();
    const arr = byBaseName.get(base) ?? [];
    arr.push(m);
    byBaseName.set(base, arr);
  }

  /** Album folders are everything under Google Photos that is NOT "Photos from <year>". */
  const isAlbumDir = (dir: string): boolean => {
    return !dir.split("/").some((s) => /^photos from \d{4}$/i.test(s));
  };

  const reportedSigPairs = new Set<string>();
  for (const [key, group] of byContent) {
    if (group.length < 2) continue;
    const dirs = new Set(group.map((m) => splitPath(m.name).dir));
    if (dirs.size > 1) {
      const hasAlbum = group.some((m) => isAlbumDir(splitPath(m.name).dir));
      const hasMain = group.some((m) => !isAlbumDir(splitPath(m.name).dir));
      if (hasAlbum && hasMain) {
        pushItem("album_copy", group.map((g) => g.name), archives[group[0].archive]?.name ?? null, {
          detail: "same_content_in_album_and_year_folder",
        });
      } else {
        pushItem("suspected_duplicate", group.map((g) => g.name), archives[group[0].archive]?.name ?? null, {
          detail: "same_name_size_crc_multiple_paths",
        });
      }
    } else {
      const archivesOf = new Set(group.map((g) => g.archive));
      if (archivesOf.size > 1) {
        for (let i = 0; i < group.length; i++) {
          for (let k = i + 1; k < group.length; k++) {
            const a = group[i];
            const b = group[k];
            if (a.archive === b.archive) continue;
            const pk = `${a.archive}:${a.name}|${b.archive}:${b.name}`;
            if (reportedSigPairs.has(pk)) continue;
            reportedSigPairs.add(pk);
            pushItem("suspected_duplicate", [a.name, b.name], archives[a.archive]?.name ?? null, {
              detail: a.name === b.name ? "same_path_same_size_crc_across_archives" : "same_content_different_names_same_dir",
            });
          }
        }
      }
    }
    void key;
  }

  for (const [base, group] of byBaseName) {
    if (group.length < 2) continue;
    const sizes = new Set(group.map((g) => g.size));
    const crcs = new Set(group.map((g) => g.crc));
    if (sizes.size <= 1 && crcs.size <= 1) continue;
    const byPath = new Map<string, MediaRecord[]>();
    for (const g of group) {
      const arr = byPath.get(g.name) ?? [];
      arr.push(g);
      byPath.set(g.name, arr);
    }
    let conflict = false;
    for (const [, arr] of byPath) {
      const variants = new Set(arr.map((a) => `${a.size}:${a.crc}`));
      if (variants.size > 1) {
        conflict = true;
        pushItem("path_conflict", arr.map((a) => a.name), archives[arr[0].archive]?.name ?? null, {
          detail: `variants:${[...variants].join(",")}`,
        });
      }
    }
    if (!conflict) {
      pushItem("same_name_different_content", group.map((g) => g.name), archives[group[0].archive]?.name ?? null, {
        detail: privacyMode ? "same_base_name_different_content" : `name:${base}`,
      });
    }
  }

  /* ---- totals ---- */

  const cnt = (cat: ItemCategory): number => counts.get(cat) ?? 0;
  const errored = archives.filter((a) => a.error).length;

  return {
    scope: {
      archivesSelected: inputs.length,
      archivesScanned: archives.length - errored,
      archivesErrored: errored,
      complete: errored === 0 && truncatedCategories.size === 0,
      aborted: archives.some((a) => a.error === "aborted"),
      privacyMode,
    },
    archives,
    archiveNumbers: {
      recognized: uniqueIdx,
      missingInRange,
      duplicatedNumbers,
    },
    matching: {
      exact: matchedExact,
      normalized: matchedNormalized,
      crossArchive: matchedCrossArchive,
      jsonBudgetSkipped,
    },
    totals: {
      media: mediaRecords.length,
      json: jsonRecords.length,
      matched: matchedExact + matchedNormalized,
      mediaWithoutJson: cnt("media_without_json"),
      orphanJson: cnt("orphan_json"),
      invalidJson: cnt("invalid_json"),
      jsonWithoutDates: cnt("json_without_dates"),
      ambiguous: cnt("ambiguous_match"),
      titleMismatch: cnt("title_mismatch"),
      suspectedDuplicates: cnt("suspected_duplicate"),
      albumCopies: cnt("album_copy"),
      sameNameDifferentContent: cnt("same_name_different_content"),
      pathConflicts: cnt("path_conflict"),
      duplicateEntries: cnt("duplicate_entry"),
      unsafePaths: cnt("unsafe_path"),
      encryptedEntries: cnt("encrypted_entry"),
      unsupportedEntries: cnt("unsupported_entry"),
      confirmedDuplicates: 0,
    },
    items,
    truncatedCategories: [...truncatedCategories],
    warnings,
  };
}

/** Read + parse one sidecar JSON entry, with local-header verification and CRC check. */
async function readSidecar(input: ScanInput, rec: JsonRecord, maxSingleJsonBytes: number): Promise<SidecarData> {
  try {
    if (rec.entry.compression === "unsupported") {
      return { title: null, photoTakenTime: null, creationTime: null, parseError: "unsupported_compression" };
    }
    const lh = await verifyLocalHeader(input.source, rec.entry);
    if (!lh.ok) {
      return { title: null, photoTakenTime: null, creationTime: null, parseError: lh.reason ?? "local_header_error" };
    }
    const data = await inflateEntry(input.source, rec.entry, lh.dataOffset, maxSingleJsonBytes);
    if (!verifyCrc(rec.entry, data)) {
      return { title: null, photoTakenTime: null, creationTime: null, parseError: "crc_mismatch" };
    }
    return parseSidecar(new TextDecoder().decode(data));
  } catch (e) {
    const code = e instanceof ZipIndexErrorEx ? e.code : "unknown_error";
    return { title: null, photoTakenTime: null, creationTime: null, parseError: code };
  }
}

/* --------------------------- export helpers --------------------------- */

const CSV_FORMULA_RE = /^[=+\-@\r\t]/;

/** Escape a value for CSV; neutralize formula injection with a leading apostrophe. */
export function csvEscape(value: string): string {
  let v = value.replace(/[\r\n]+/g, " ");
  if (CSV_FORMULA_RE.test(v)) v = `'${v}`;
  if (/[",;]/.test(v)) v = `"${v.replace(/"/g, '""')}"`;
  return v;
}

export function reportToCsv(report: TakeoutReport): string {
  const header = "category,archive,detail,photoTakenTimeUtc,creationTimeUtc,paths";
  const rows = report.items.map((it) => {
    const utc = (ts?: number | null) =>
      ts ? new Date(ts * 1000).toISOString() : "";
    return [
      csvEscape(it.category),
      csvEscape(it.archive ?? ""),
      csvEscape(it.detail ?? ""),
      utc(it.photoTakenTime),
      utc(it.creationTime),
      csvEscape(it.paths.join(" | ")),
    ].join(",");
  });
  return [header, ...rows].join("\n") + "\n";
}
