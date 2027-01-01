import { computeBalanceCheck, inferDirections, round2, setDirection, addWarning } from "./balance.ts";
import type {
  Direction,
  ParseOutcome,
  RawTextItem,
  SourceBox,
  StatementPage,
  StatementParseResult,
  Transaction,
  WarningCode,
} from "./types.ts";

/* --------------------------------- dates --------------------------------- */

export interface DateContext {
  /** Day/month order established by unambiguous dates elsewhere in the document. */
  order: "dmy" | "mdy" | null;
  /** Year used for yearless dates (from a full date or the statement period). */
  year: number | null;
}

export interface ResolvedDate {
  iso: string | null;
  altIso: string | null;
  raw: string;
  rest: string;
  warnings: WarningCode[];
}

interface DateMatch {
  raw: string;
  kind: "ymd" | "named" | "numeric";
  year: number | null;
  yearless: boolean;
  a: number;
  b: number;
  sep: string;
  orderHint: "dmy" | "mdy" | null;
  named?: { year: number; month: number; day: number };
}

const MONTH_NAMES: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

function monthFromName(word: string): number | null {
  const lower = word.toLowerCase().replace(/\.$/, "");
  for (const [name, num] of Object.entries(MONTH_NAMES)) {
    if (lower === name || lower === name.slice(0, 3)) return num;
  }
  return null;
}

function toFullYear(y: number): number {
  if (y >= 1000) return y;
  return y < 70 ? 2000 + y : 1900 + y;
}

function validYmd(y: number, m: number, d: number): boolean {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isoOf(y: number, m: number, d: number): string | null {
  if (!validYmd(y, m, d)) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function numericHint(a: number, b: number): "dmy" | "mdy" | null | "invalid" {
  if (a > 12 && b <= 12) return "dmy";
  if (b > 12 && a <= 12) return "mdy";
  if (a > 12 && b > 12) return "invalid";
  return null;
}

function matchDatePrefix(text: string): DateMatch | null {
  // YYYY-MM-DD (also / and . separators)
  let m = text.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?!\d)/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return {
      raw: m[0], kind: "ymd", year, yearless: false, a: month, b: day, sep: "-",
      orderHint: null, named: { year, month, day },
    };
  }

  // January 15, 2024 / Jan 15 2024
  m = text.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{2,4})(?!\d)/);
  if (m) {
    const month = monthFromName(m[1]);
    if (!month) return null;
    const day = Number(m[2]);
    const year = toFullYear(Number(m[3]));
    return {
      raw: m[0], kind: "named", year, yearless: false, a: month, b: day, sep: " ",
      orderHint: null, named: { year, month, day },
    };
  }

  // 15 January 2024 / 15-Jan-2024 / 15Jan2024
  m = text.match(/^(\d{1,2})[\s-]*([A-Za-z]{3,9})\.?,?[\s-]*(\d{2,4})(?!\d)/);
  if (m) {
    const month = monthFromName(m[2]);
    if (!month) return null;
    const day = Number(m[1]);
    const year = toFullYear(Number(m[3]));
    return {
      raw: m[0], kind: "named", year, yearless: false, a: month, b: day, sep: " ",
      orderHint: null, named: { year, month, day },
    };
  }

  // 01/15/2024 / 15.01.2024 / 01-15-24
  m = text.match(/^(\d{1,2})([/.-])(\d{1,2})\2(\d{2,4})(?!\d)/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[3]);
    const year = toFullYear(Number(m[4]));
    if (a < 1 || b < 1) return null;
    const hint = numericHint(a, b);
    if (hint === "invalid") return null;
    return {
      raw: m[0], kind: "numeric", year, yearless: false, a, b, sep: m[2], orderHint: hint,
    };
  }

  // 01/15 or 15.01 (year comes from context)
  m = text.match(/^(\d{1,2})([/.-])(\d{1,2})(?!\d)(?![/.-]\d)/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[3]);
    if (a < 1 || b < 1) return null;
    const hint = numericHint(a, b);
    if (hint === "invalid") return null;
    return {
      raw: m[0], kind: "numeric", year: null, yearless: true, a, b, sep: m[2], orderHint: hint,
    };
  }

  return null;
}

/** Resolve a date at the start of `text`. Returns null when no date token starts the text. */
export function resolveDateToken(text: string, ctx: DateContext): ResolvedDate | null {
  const lead = text.replace(/^\s+/, "");
  if (!lead) return null;
  const match = matchDatePrefix(lead);
  if (!match) return null;
  const rest = lead.slice(match.raw.length).trim();
  const warnings: WarningCode[] = [];

  if (match.kind === "ymd" && match.named) {
    const iso = isoOf(match.named.year, match.named.month, match.named.day);
    if (!iso) return null;
    return { iso, altIso: null, raw: match.raw, rest, warnings };
  }

  if (match.kind === "named" && match.named) {
    const iso = isoOf(match.named.year, match.named.month, match.named.day);
    if (!iso) return null;
    return { iso, altIso: null, raw: match.raw, rest, warnings };
  }

  // Numeric (full or yearless)
  let year = match.year;
  if (match.yearless) {
    year = ctx.year;
    if (year === null) {
      warnings.push("date_parse_failed");
      return { iso: null, altIso: null, raw: match.raw, rest, warnings };
    }
    warnings.push("year_inferred");
  }
  const y = year as number;

  let order = match.orderHint ?? ctx.order;
  let ambiguousOrder = false;
  if (!order) {
    order = match.sep === "." ? "dmy" : "mdy";
    ambiguousOrder = true;
  }
  const primary = order === "dmy" ? { m: match.b, d: match.a } : { m: match.a, d: match.b };
  const iso = isoOf(y, primary.m, primary.d);
  if (!iso) return null;
  let altIso: string | null = null;
  if (ambiguousOrder) {
    warnings.push("ambiguous_date");
    const alt = order === "dmy" ? { m: match.a, d: match.b } : { m: match.b, d: match.a };
    altIso = isoOf(y, alt.m, alt.d);
  }
  return { iso, altIso, raw: match.raw, rest, warnings };
}

/** Parse a date string typed by the user (used when editing rows). */
export function parseDateText(text: string, ctx: DateContext = { order: null, year: null }): {
  iso: string | null;
  warnings: WarningCode[];
} {
  const resolved = resolveDateToken(text, ctx);
  if (!resolved || resolved.rest.length > 0) return { iso: null, warnings: ["date_parse_failed"] };
  return { iso: resolved.iso, warnings: resolved.warnings };
}

/* -------------------------------- amounts -------------------------------- */

export interface ParsedAmount {
  value: number;
  marker: "CR" | "DR" | null;
  ambiguous: boolean;
}

function normalizeNumeric(s: string): { value: number; ambiguous: boolean } | null {
  const t = s.replace(/['’]/g, "");
  if (!/^\d+(?:[.,]\d+)*$/.test(t)) return null;
  const dotIdx = t.lastIndexOf(".");
  const commaIdx = t.lastIndexOf(",");
  let decimalSep: "." | "," | null = null;
  if (dotIdx >= 0 && commaIdx >= 0) decimalSep = dotIdx > commaIdx ? "." : ",";
  else if (dotIdx >= 0) decimalSep = ".";
  else if (commaIdx >= 0) decimalSep = ",";

  let normalized: string;
  let ambiguous = false;
  if (decimalSep) {
    const parts = t.split(decimalSep);
    const decimals = parts[parts.length - 1];
    const other = decimalSep === "." ? "," : ".";
    if (parts.length > 2) {
      if (decimals.length <= 2) normalized = parts.slice(0, -1).join("") + "." + decimals;
      else normalized = parts.join("");
    } else if (dotIdx >= 0 && commaIdx >= 0) {
      normalized = parts[0].split(other).join("") + "." + decimals;
    } else if (decimals.length === 3) {
      if (parts[0] === "0") normalized = "0." + decimals;
      else {
        normalized = parts[0] + decimals;
        ambiguous = true;
      }
    } else if (decimals.length > 3) {
      normalized = parts[0] + "." + decimals;
    } else {
      normalized = parts[0] + "." + decimals;
    }
  } else {
    normalized = t;
  }
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return { value: Math.round(value * 10000) / 10000, ambiguous };
}

/** Parse a full cell/string as an amount. Returns null unless the whole text is an amount. */
export function parseAmountToken(text: string): ParsedAmount | null {
  let s = text.trim();
  if (!s) return null;
  let marker: "CR" | "DR" | null = null;
  let neg = false;

  for (let i = 0; i < 8; i++) {
    const before = s;
    s = s.trim();
    const paren = s.match(/^\((.*)\)$/);
    if (paren) {
      neg = !neg;
      s = paren[1].trim();
    }
    const mEnd = s.match(/\s*(CR|DR)\.?$/i);
    if (mEnd && mEnd.index !== undefined) {
      marker = mEnd[1].toUpperCase() as "CR" | "DR";
      s = s.slice(0, mEnd.index).trim();
    }
    if (s.startsWith("-") || s.startsWith("\u2212") || s.startsWith("\u2013")) {
      neg = !neg;
      s = s.slice(1).trim();
    } else if (s.startsWith("+")) {
      s = s.slice(1).trim();
    }
    if (s.endsWith("-")) {
      neg = !neg;
      s = s.slice(0, -1).trim();
    }
    if (s === before) break;
  }
  if (!s) return null;

  s = s
    .replace(/[$€£¥₹₽₩]/g, " ")
    .replace(/\b(?:USD|EUR|GBP|JPY|CNY|RMB|CAD|AUD|NZD|CHF|HKD|SGD|INR|KRW|RUB|BRL|MXN|ZAR|SEK|NOK|DKK|PLN|TRY|AED|SAR)\b/gi, " ")
    .replace(/[\s\u00A0\u202F]/g, "");
  if (!/^\d/.test(s)) return null;

  const num = normalizeNumeric(s);
  if (!num) return null;
  if (num.value > 1e12) return null;
  return { value: neg ? -Math.abs(num.value) : num.value, marker, ambiguous: num.ambiguous };
}

/* ----------------------------- layout: lines ----------------------------- */

export interface LineCell {
  text: string;
  x: number;
  right: number;
}

export interface Line {
  id: string;
  page: number;
  y: number;
  h: number;
  cells: LineCell[];
  text: string;
  box: SourceBox;
}

/** Convert raw pdf.js text content items into top-origin positioned items. */
export function viewportItemsToRaw(
  items: Array<{ str?: string; transform?: number[]; width?: number; height?: number }>,
  viewportHeight: number,
): RawTextItem[] {
  const out: RawTextItem[] = [];
  for (const it of items) {
    if (typeof it.str !== "string" || it.str.trim().length === 0) continue;
    const tr = it.transform;
    if (!tr || tr.length < 6) continue;
    const h = it.height && it.height > 0 ? it.height : Math.abs(tr[3]) || 10;
    out.push({ str: it.str, x: tr[4], y: viewportHeight - tr[5], w: it.width ?? 0, h });
  }
  return out;
}

export function reconstructLines(page: StatementPage): Line[] {
  const items = page.items
    .filter((it) => it.str.trim().length > 0)
    .map((it) => ({ ...it, h: it.h > 0 ? it.h : 8, w: Math.max(0, it.w) }));
  if (items.length === 0) return [];
  items.sort((a, b) => a.y - b.y || a.x - b.x);

  const clusters: RawTextItem[][] = [];
  for (const it of items) {
    const last = clusters[clusters.length - 1];
    if (last) {
      const refY = last[0].y;
      const tol = Math.max(2, 0.45 * Math.max(last[0].h, it.h));
      if (Math.abs(it.y - refY) <= tol) {
        last.push(it);
        continue;
      }
    }
    clusters.push([it]);
  }

  const lines: Line[] = [];
  clusters.forEach((cluster, idx) => {
    cluster.sort((a, b) => a.x - b.x);
    const h = Math.max(...cluster.map((i) => i.h));
    const gapTol = Math.max(4.5, 0.55 * h);
    const cells: Array<{ parts: string[]; x: number; right: number }> = [];
    for (const it of cluster) {
      const cur = cells[cells.length - 1];
      if (cur && it.x - cur.right > gapTol) {
        cells.push({ parts: [it.str], x: it.x, right: it.x + it.w });
      } else if (cur) {
        const gap = it.x - cur.right;
        const lastPart = cur.parts[cur.parts.length - 1] ?? "";
        const needSpace = gap > 0.22 * h && !/\s$/.test(lastPart) && !/^\s/.test(it.str);
        cur.parts.push((needSpace ? " " : "") + it.str);
        cur.right = Math.max(cur.right, it.x + it.w);
      } else {
        cells.push({ parts: [it.str], x: it.x, right: it.x + it.w });
      }
    }
    const finalCells: LineCell[] = cells.map((c) => ({
      text: c.parts.join("").replace(/\s+/g, " ").trim(),
      x: c.x,
      right: c.right,
    }));
    const minX = Math.min(...finalCells.map((c) => c.x));
    const maxRight = Math.max(...finalCells.map((c) => c.right));
    const minY = Math.min(...cluster.map((i) => i.y));
    const box: SourceBox = {
      page: page.pageNumber,
      x: minX,
      y: minY - 0.9 * h,
      w: Math.max(1, maxRight - minX),
      h: 1.25 * h,
    };
    lines.push({
      id: `p${page.pageNumber}:l${idx}`,
      page: page.pageNumber,
      y: minY,
      h,
      cells: finalCells,
      text: finalCells.map((c) => c.text).join(" ").trim(),
      box,
    });
  });
  return lines;
}

/* ----------------------- header/footer & column roles ---------------------- */

const PAGE_NUM_RE = /^(?:(?:page|pg\.?)\s*)?\d+\s*(?:of|\/)\s*\d+$|^(?:page|pg\.?)\s*\d+$|^[-–—]\s*\d+\s*[-–—]$/i;
const CONTINUED_RE = /continued\s+(?:on\s+)?next\s+page|continued\s+below/i;

function normText(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

function findHeaderFooterIds(pageLines: Line[][]): Set<string> {
  const ids = new Set<string>();
  const seen = new Map<string, Set<number>>();
  if (pageLines.length >= 2) {
    pageLines.forEach((lines, pageIdx) => {
      const picks: Array<{ zone: string; text: string }> = [];
      lines.slice(0, 4).forEach((l) => picks.push({ zone: "top", text: normText(l.text) }));
      lines.slice(-4).forEach((l) => picks.push({ zone: "bottom", text: normText(l.text) }));
      for (const p of picks) {
        if (!p.text) continue;
        const key = `${p.zone}:${p.text}`;
        if (!seen.has(key)) seen.set(key, new Set());
        seen.get(key)!.add(pageIdx);
      }
    });
  }
  for (const lines of pageLines) {
    for (const line of lines) {
      const t = line.text.trim();
      if (!t) continue;
      if (PAGE_NUM_RE.test(t) || CONTINUED_RE.test(t)) {
        ids.add(line.id);
        continue;
      }
      if (pageLines.length >= 2) {
        const key = normText(t);
        const topZone = lines.slice(0, 4).includes(line);
        const bottomZone = lines.slice(-4).includes(line);
        if (topZone && (seen.get(`top:${key}`)?.size ?? 0) >= 2) ids.add(line.id);
        else if (bottomZone && (seen.get(`bottom:${key}`)?.size ?? 0) >= 2) ids.add(line.id);
      }
    }
  }
  return ids;
}

export type ColumnRole = "date" | "description" | "debit" | "credit" | "balance" | "amount";
export type AmountRole = "debit" | "credit" | "balance" | "amount";

export interface HeaderRoleCell {
  role: ColumnRole;
  x: number;
  right: number;
  center: number;
}

const ROLE_PATTERNS: Array<{ role: ColumnRole; re: RegExp }> = [
  { role: "date", re: /\bdate\b|\bposted\b|\bposting\b/i },
  { role: "description", re: /\bdescription\b|\bdetails?\b|\bparticulars\b|\bnarrative\b|\bmemo\b|\bpayee\b/i },
  { role: "debit", re: /\bdebits?\b|\bwithdrawals?\b|\bpaid\s*out\b|\bmoney\s*out\b/i },
  { role: "credit", re: /\bcredits?\b|\bdeposits?\b|\bpaid\s*in\b|\bmoney\s*in\b/i },
  { role: "balance", re: /\bbalance\b|\bbal\.?\b/i },
  { role: "amount", re: /^amount\b|\bamt\b/i },
];

function classifyHeaderCell(text: string): ColumnRole | null {
  const t = text.trim();
  if (!t) return null;
  for (const { role, re } of ROLE_PATTERNS) {
    if (re.test(t)) {
      // "Transaction Date" should be date, never description
      if (role === "description" && /\bdate\b/i.test(t)) continue;
      return role;
    }
  }
  return null;
}

export function detectHeaderRoles(line: Line): HeaderRoleCell[] | null {
  const roles: HeaderRoleCell[] = [];
  for (const cell of line.cells) {
    const role = classifyHeaderCell(cell.text);
    if (role) roles.push({ role, x: cell.x, right: cell.right, center: (cell.x + cell.right) / 2 });
  }
  const seen = new Set(roles.map((r) => r.role));
  if (!seen.has("date")) return null;
  if (seen.size < 2) return null;
  if (!roles.some((r) => r.role !== "date")) return null;
  if (!roles.some((r) => r.role === "description" || r.role === "debit" || r.role === "credit" || r.role === "balance" || r.role === "amount")) {
    return null;
  }
  return roles;
}

/* --------------------------- statement metadata --------------------------- */

const OPENING_RE = /\b(opening|beginning|starting|previous)\s+balance\b/i;
const CLOSING_RE = /\b(closing|ending|new|final)\s+balance\b/i;
const BROUGHT_FWD_RE = /\bbalance\s+(?:b\/f|brought\s+forward)\b/i;
const CARRIED_FWD_RE = /\bbalance\s+(?:c\/f|carried\s+forward)\b/i;
const TOTALS_RE = /^(?:sub\s*)?totals?\b|^total\s+(?:debits?|credits?|withdrawals?|deposits?|payments?)\b/i;
const BOILERPLATE_RE = /^(thank you|member fdic|equal housing|www\.|https?:\/\/|customer service|questions\?|please\s+(?:examine|review|report))/i;

function extractLineAmount(line: Line, skipCellIndex = -1): ParsedAmount | null {
  for (let i = 0; i < line.cells.length; i++) {
    if (i === skipCellIndex) continue;
    const parsed = parseAmountToken(line.cells[i].text);
    if (parsed) return parsed;
  }
  // Fallback: amount embedded at the end of a merged text cell
  const m = line.text.match(/([(]?[-+]?\s*[$€£¥₹]?\s*\d[\d,.'’\s]*[)]?(?:\s*(?:CR|DR))?\.?)\s*$/i);
  if (m) {
    const parsed = parseAmountToken(m[1]);
    if (parsed) return parsed;
  }
  return null;
}

/* --------------------------- date hints & columns -------------------------- */

function leadingDateInfo(line: Line, ctx: DateContext): { cellIndex: number; resolved: ResolvedDate } | null {
  if (line.cells.length === 0) return null;
  const first = resolveDateToken(line.cells[0].text, ctx);
  if (first) return { cellIndex: 0, resolved: first };
  if (line.cells.length >= 2) {
    const t1 = line.cells[1].text.trim();
    // Only trust a full-cell date in the second column (e.g. "POS | 01/15/2024 | ...").
    // Yearless dotted values like "1.15" are rejected here because they are more
    // likely plain numbers than dates.
    const dateLike = t1.includes("/") || t1.includes("-") || t1.includes(" ") || t1.includes(",");
    if (dateLike) {
      const second = resolveDateToken(t1, ctx);
      if (second && second.rest.length === 0 && second.iso) {
        return { cellIndex: 1, resolved: second };
      }
    }
  }
  return null;
}

interface AmountCluster {
  right: number;
  role: AmountRole | null;
  count: number;
}

function buildClusters(rights: number[]): AmountCluster[] {
  const sorted = [...rights].sort((a, b) => a - b);
  const clusters: AmountCluster[] = [];
  for (const r of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(r - last.right) <= 9) {
      last.right = (last.right * last.count + r) / (last.count + 1);
      last.count++;
    } else {
      clusters.push({ right: r, role: null, count: 1 });
    }
  }
  return clusters;
}

function mapClusters(clusters: AmountCluster[], headerRoles: HeaderRoleCell[] | null): boolean {
  const amountRoles = (headerRoles ?? []).filter(
    (r): r is HeaderRoleCell & { role: AmountRole } =>
      r.role === "debit" || r.role === "credit" || r.role === "balance" || r.role === "amount",
  );
  if (amountRoles.length > 0) {
    const pairs: Array<{ cluster: AmountCluster; dist: number; role: AmountRole }> = [];
    for (const cluster of clusters) {
      for (const hr of amountRoles) {
        const dist = Math.min(Math.abs(cluster.right - hr.right), Math.abs(cluster.right - hr.center));
        pairs.push({ cluster, dist, role: hr.role });
      }
    }
    pairs.sort((a, b) => a.dist - b.dist);
    const takenClusters = new Set<AmountCluster>();
    const takenRoles = new Set<AmountRole>();
    for (const p of pairs) {
      if (p.dist > 40) continue;
      if (takenClusters.has(p.cluster) || takenRoles.has(p.role)) continue;
      p.cluster.role = p.role;
      takenClusters.add(p.cluster);
      takenRoles.add(p.role);
    }
    return false;
  }

  const ordered = [...clusters].sort((a, b) => a.right - b.right);
  let roles: AmountRole[] = [];
  if (ordered.length === 1) roles = ["amount"];
  else if (ordered.length === 2) roles = ["amount", "balance"];
  else roles = ["debit", "credit", "balance"];
  if (ordered.length <= 3) {
    ordered.forEach((c, i) => { c.role = roles[i] ?? null; });
  } else {
    const tail = ordered.slice(-3);
    tail.forEach((c, i) => { c.role = (["debit", "credit", "balance"] as AmountRole[])[i]; });
  }
  return true;
}

function clusterForCell(right: number, clusters: AmountCluster[]): AmountCluster | null {
  let best: AmountCluster | null = null;
  let bestDist = Infinity;
  for (const c of clusters) {
    const d = Math.abs(c.right - right);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best && bestDist <= 25 ? best : null;
}

/* ------------------------------ main parser ------------------------------ */

interface AnalyzedLine {
  dateCellIndex: number;
  date: ResolvedDate | null;
  descText: string;
  amounts: Array<{ role: AmountRole; value: number; marker: "CR" | "DR" | null; ambiguous: boolean }>;
}

function analyzeLine(line: Line, ctx: DateContext, clusters: AmountCluster[]): AnalyzedLine {
  const dateInfo = leadingDateInfo(line, ctx);
  const dateCellIndex = dateInfo ? dateInfo.cellIndex : -1;
  const amounts: AnalyzedLine["amounts"] = [];
  const descParts: string[] = [];
  for (let i = 0; i < line.cells.length; i++) {
    const cell = line.cells[i];
    if (i === dateCellIndex) {
      if (dateInfo?.resolved.rest) descParts.push(dateInfo.resolved.rest);
      continue;
    }
    const parsed = parseAmountToken(cell.text);
    if (parsed) {
      const cluster = clusterForCell(cell.right, clusters);
      if (cluster && cluster.role) {
        amounts.push({ role: cluster.role, value: parsed.value, marker: parsed.marker, ambiguous: parsed.ambiguous });
        continue;
      }
    }
    if (cell.text) descParts.push(cell.text);
  }
  return {
    dateCellIndex,
    date: dateInfo ? dateInfo.resolved : null,
    descText: descParts.join(" ").replace(/\s+/g, " ").trim(),
    amounts,
  };
}

export function parseStatement(pages: StatementPage[]): ParseOutcome {
  if (pages.length === 0) return { ok: false, code: "empty" };
  const textCharCount = pages.reduce(
    (n, p) => n + p.items.reduce((m, it) => m + it.str.trim().length, 0),
    0,
  );
  if (textCharCount < 20) return { ok: false, code: "no_text" };

  const pageLines: Line[][] = pages.map((p) => reconstructLines(p));
  const hfIds = findHeaderFooterIds(pageLines);
  const allLines = pageLines.flat();
  const headerFooterLineCount = allLines.filter((l) => hfIds.has(l.id)).length;

  // 1. Column header detection (scan all lines; repeated headers may be filtered as HF later)
  let headerRoles: HeaderRoleCell[] | null = null;
  let headerScore = 0;
  const headerLineIds = new Set<string>();
  for (const line of allLines) {
    const roles = detectHeaderRoles(line);
    if (!roles) continue;
    headerLineIds.add(line.id);
    const score = roles.length;
    if (score > headerScore) {
      headerScore = score;
      headerRoles = roles;
    }
  }

  // 2. Period + year hints
  let periodText: string | null = null;
  let yearHint: number | null = null;
  for (const line of allLines) {
    const m = line.text.match(/(?:statement\s+)?period\s*[:\-]?\s*(.+)$/i);
    if (m && !periodText) {
      periodText = m[1].trim().slice(0, 120);
    }
    if (!yearHint) {
      const ym = line.text.match(/\b(19|20)\d{2}\b/);
      if (ym && /period|from|through|to\b/i.test(line.text)) {
        yearHint = Number(line.text.match(/\b(19|20)\d{2}\b/)![0]);
      }
    }
  }

  // 3. Day/month order hints from leading dates
  let dmyCount = 0;
  let mdyCount = 0;
  let yearHintFromDates: number | null = null;
  for (const line of allLines) {
    if (hfIds.has(line.id) || headerLineIds.has(line.id)) continue;
    if (line.cells.length === 0) continue;
    const lead = line.cells[0].text.replace(/^\s+/, "");
    const m = matchDatePrefix(lead);
    if (!m) continue;
    if (m.kind === "numeric" && !m.yearless) {
      if (m.orderHint === "dmy") dmyCount++;
      else if (m.orderHint === "mdy") mdyCount++;
      if (yearHintFromDates === null && m.year) yearHintFromDates = m.year;
    } else if (m.kind === "named" && m.named) {
      if (yearHintFromDates === null) yearHintFromDates = m.named.year;
    }
  }
  const ctx: DateContext = {
    order: dmyCount > mdyCount ? "dmy" : mdyCount > dmyCount ? "mdy" : null,
    year: yearHintFromDates ?? yearHint,
  };

  // 4. Metadata lines (opening/closing balance, totals, boilerplate)
  const metaIds = new Set<string>();
  let openingBalance: number | null = null;
  let closingBalance: number | null = null;
  let ignoredLineCount = 0;

  for (const line of allLines) {
    if (hfIds.has(line.id) || headerLineIds.has(line.id)) continue;
    if (line.cells.length === 0) continue;
    // Dated lines are transactions, never metadata
    if (resolveDateToken(line.cells[0].text, ctx)) continue;
    const text = line.text;
    if (OPENING_RE.test(text)) {
      const amt = extractLineAmount(line);
      if (amt) {
        normaliseBalanceAmt(amt);
        if (openingBalance === null) openingBalance = round2(amt.value);
      }
      metaIds.add(line.id);
    } else if (CLOSING_RE.test(text)) {
      const amt = extractLineAmount(line);
      if (amt) {
        normaliseBalanceAmt(amt);
        if (closingBalance === null) closingBalance = round2(amt.value);
      }
      metaIds.add(line.id);
    } else if (BROUGHT_FWD_RE.test(text)) {
      const amt = extractLineAmount(line);
      if (amt) {
        normaliseBalanceAmt(amt);
        if (openingBalance === null) openingBalance = round2(amt.value);
      }
      metaIds.add(line.id);
    } else if (CARRIED_FWD_RE.test(text)) {
      metaIds.add(line.id);
      ignoredLineCount++;
    } else if (TOTALS_RE.test(text)) {
      metaIds.add(line.id);
      ignoredLineCount++;
    } else if (BOILERPLATE_RE.test(text)) {
      metaIds.add(line.id);
      ignoredLineCount++;
    }
  }

  // 5. Amount column clustering
  const rights: number[] = [];
  for (const line of allLines) {
    if (hfIds.has(line.id) || headerLineIds.has(line.id) || metaIds.has(line.id)) continue;
    const dateInfo = leadingDateInfo(line, ctx);
    for (let i = 0; i < line.cells.length; i++) {
      if (dateInfo && dateInfo.cellIndex === i) continue;
      const cell = line.cells[i];
      if (parseAmountToken(cell.text)) rights.push(cell.right);
    }
  }
  const clusters = buildClusters(rights);
  const columnsInferred = mapClusters(clusters, headerRoles);

  // 6. Build transactions
  const transactions: Transaction[] = [];
  interface PendingRow {
    date: ResolvedDate | null;
    rawDate: string;
    descParts: string[];
    amounts: AnalyzedLine["amounts"];
    lineIds: string[];
    boxes: SourceBox[];
    page: number;
    lastY: number;
  }
  let pending: PendingRow | null = null;
  let lastTxn: Transaction | null = null;
  let lastLine: Line | null = null;

  const commitPending = () => {
    if (!pending) return;
    const p = pending;
    pending = null;
    const desc = p.descParts.join(" ").replace(/\s+/g, " ").trim();
    if (p.amounts.length === 0) {
      if (desc) ignoredLineCount++;
      return;
    }
    const warnings: WarningCode[] = [];
    if (p.date) warnings.push(...p.date.warnings);
    else warnings.push("date_parse_failed");

    let debit: number | null = null;
    let credit: number | null = null;
    let balance: number | null = null;
    let genericAmount: number | null = null;
    let marker: "CR" | "DR" | null = null;
    let amountAmbiguous = false;
    for (const a of p.amounts) {
      if (a.ambiguous) amountAmbiguous = true;
      if (a.role === "debit") debit = Math.abs(round2(a.value));
      else if (a.role === "credit") credit = Math.abs(round2(a.value));
      else if (a.role === "balance") balance = round2(a.value);
      else if (a.role === "amount") {
        genericAmount = round2(a.value);
        if (a.marker) marker = a.marker;
      }
    }
    if (amountAmbiguous) warnings.push("amount_ambiguous");

    const tx: Transaction = {
      id: `t${transactions.length + 1}`,
      page: p.page,
      lineIds: p.lineIds,
      date: p.date?.iso ?? null,
      dateAlt: p.date?.altIso ?? null,
      rawDate: p.rawDate,
      description: desc,
      debit,
      credit,
      amount: null,
      signedAmount: null,
      direction: null,
      balance,
      warnings,
      sources: p.boxes,
    };

    const absAmount = Math.abs(genericAmount ?? 0);
    if (debit !== null && debit > 0) {
      tx.amount = debit;
      tx.direction = "debit";
      tx.signedAmount = -debit;
      tx.credit = credit && credit > 0 ? credit : null;
    } else if (credit !== null && credit > 0) {
      tx.amount = credit;
      tx.direction = "credit";
      tx.signedAmount = credit;
      tx.debit = debit && debit > 0 ? debit : null;
    } else if (genericAmount !== null && absAmount > 0) {
      tx.amount = absAmount;
      let dir: Direction | null = null;
      if (marker === "DR") dir = "debit";
      else if (marker === "CR") dir = "credit";
      else if (genericAmount < 0) dir = "debit";
      else {
        dir = "credit";
        warnings.push("direction_ambiguous");
      }
      setDirection(tx, dir);
    } else {
      warnings.push("missing_amount");
    }
    if (columnsInferred) warnings.push("columns_inferred");
    if (tx.balance !== null && tx.amount === null) {
      // Balance-only row (e.g. interest posting with zero movement)
      if (!warnings.includes("missing_amount")) warnings.push("missing_amount");
    }
    tx.warnings = [...new Set(warnings)];

    transactions.push(tx);
    lastTxn = tx;
  };

  for (let pi = 0; pi < pageLines.length; pi++) {
    for (const line of pageLines[pi]) {
      if (hfIds.has(line.id) || headerLineIds.has(line.id) || metaIds.has(line.id)) continue;
      if (!line.text) continue;
      const analyzed = analyzeLine(line, ctx, clusters);
      const hasDate = analyzed.date !== null;
      const hasAmounts = analyzed.amounts.length > 0;

      if (hasDate) {
        // Flush any previous dated candidate before starting a new row
        commitPending();
        pending = {
          date: analyzed.date,
          rawDate: analyzed.date!.raw,
          descParts: analyzed.descText ? [analyzed.descText] : [],
          amounts: analyzed.amounts,
          lineIds: [line.id],
          boxes: [line.box],
          page: line.page,
          lastY: line.y,
        };
        lastLine = line;
        continue;
      }

      // Undated line
      const startsTotals = TOTALS_RE.test(line.text);
      if (startsTotals) {
        if (pending && pending.amounts.length === 0 && pending.descParts.length === 0) pending = null;
        ignoredLineCount++;
        lastLine = line;
        continue;
      }

      if (hasAmounts) {
        const p = pending as PendingRow | null;
        if (p && p.amounts.length === 0) {
          p.amounts = analyzed.amounts;
          p.lineIds.push(line.id);
          p.boxes.push(line.box);
          p.lastY = line.y;
          if (analyzed.descText) p.descParts.push(analyzed.descText);
          lastLine = line;
          continue;
        }
        if (p) commitPending();
        // Undated row with an amount: surface it with a date warning instead of dropping it
        pending = {
          date: null,
          rawDate: "",
          descParts: analyzed.descText ? [analyzed.descText] : [],
          amounts: analyzed.amounts,
          lineIds: [line.id],
          boxes: [line.box],
          page: line.page,
          lastY: line.y,
        };
        commitPending();
        lastLine = line;
        continue;
      }

      // Undated line without amounts: description continuation
      const text = analyzed.descText;
      if (!text) {
        lastLine = line;
        continue;
      }
      if (BOILERPLATE_RE.test(text)) {
        ignoredLineCount++;
        lastLine = line;
        continue;
      }
      const p = pending as PendingRow | null;
      if (p) {
        const contiguous =
          (line.page === p.page && line.y - p.lastY <= 24) ||
          (line.page === p.page + 1);
        if (contiguous) {
          p.descParts.push(text);
          p.lineIds.push(line.id);
          p.boxes.push(line.box);
          p.lastY = line.y;
        } else {
          commitPending();
          ignoredLineCount++;
        }
      } else if (lastTxn && lastLine) {
        const txn = lastTxn as Transaction;
        const contiguous =
          (line.page === lastLine.page && line.y - lastLine.y <= 24) ||
          (line.page === lastLine.page + 1);
        if (contiguous) {
          txn.description = `${txn.description} ${text}`.trim();
          txn.lineIds.push(line.id);
          txn.sources.push(line.box);
        } else {
          ignoredLineCount++;
        }
      } else {
        ignoredLineCount++;
      }
      lastLine = line;
    }
  }
  commitPending();

  if (transactions.length === 0) return { ok: false, code: "no_transactions" };

  // Closing balance fallback: last row that carries a balance
  let lastRowBalance: number | null = null;
  for (let i = transactions.length - 1; i >= 0; i--) {
    if (transactions[i].balance !== null) {
      lastRowBalance = transactions[i].balance;
      break;
    }
  }
  const closingFromRow = closingBalance === null && lastRowBalance !== null;
  const effectiveClosing = closingBalance ?? lastRowBalance;

  const inferred = inferDirections(transactions, openingBalance);
  const effectiveOpening = openingBalance ?? inferred.derivedOpening;
  const openingDerived = openingBalance === null && inferred.derivedOpening !== null;
  const balance = computeBalanceCheck(inferred.rows, {
    opening: effectiveOpening,
    closing: effectiveClosing,
    openingDerived,
    closingFromRow,
    chainMismatches: inferred.chainMismatches,
  });

  const warnings: Partial<Record<WarningCode, number>> = {};
  for (const tx of inferred.rows) {
    for (const code of tx.warnings) {
      warnings[code] = (warnings[code] ?? 0) + 1;
    }
  }

  const result: StatementParseResult = {
    pageCount: pages.length,
    transactions: inferred.rows,
    balance,
    headerFound: headerRoles !== null,
    columnsInferred,
    openingBalance: effectiveOpening,
    closingBalance: effectiveClosing,
    periodText,
    ignoredLineCount,
    headerFooterLineCount,
    textCharCount,
    warnings,
  };
  return { ok: true, result };
}

function normaliseBalanceAmt(amt: ParsedAmount): void {
  if (amt.marker === "DR" && amt.value > 0) amt.value = -amt.value;
}

export { addWarning };
