import JSZip from "jszip";
import type { Transaction } from "./types.ts";

export const EXPORT_COLUMNS = [
  "Date",
  "Description",
  "Amount",
  "Balance",
  "Debit",
  "Credit",
  "Page",
  "Warnings",
] as const;

export interface ExportRow {
  date: string | null;
  description: string;
  amount: number | null;
  balance: number | null;
  debit: number | null;
  credit: number | null;
  page: number;
  warnings: string;
}

export function buildExportRows(rows: Transaction[]): ExportRow[] {
  return rows.map((r) => ({
    date: r.date,
    description: r.description,
    amount: r.signedAmount,
    balance: r.balance,
    debit: r.debit,
    credit: r.credit,
    page: r.page,
    warnings: r.warnings.join("; "),
  }));
}

function cleanText(value: string): string {
  return value.replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Spreadsheet formula-injection protection for CSV text cells: any cell that
 * starts with = + - @ or a control character is prefixed with a single quote.
 * Only applied to text cells, never to numeric columns (negative numbers stay
 * negative numbers).
 */
export function sanitizeCsvText(value: string): string {
  const text = cleanText(value);
  if (/^[=+\-@\t\r]/.test(text)) return `'${text}`;
  return text;
}

export function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value) || /^\s|\s$/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function formatAmountCell(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "";
  const v = Object.is(n, -0) ? 0 : n;
  return v.toFixed(2);
}

export function buildCsv(rows: Transaction[], opts: { bom?: boolean } = {}): string {
  const bom = opts.bom ?? true;
  const lines: string[] = [EXPORT_COLUMNS.map(csvEscape).join(",")];
  for (const row of buildExportRows(rows)) {
    const cells = [
      row.date ?? "",
      sanitizeCsvText(row.description),
      formatAmountCell(row.amount),
      formatAmountCell(row.balance),
      formatAmountCell(row.debit),
      formatAmountCell(row.credit),
      String(row.page),
      sanitizeCsvText(row.warnings),
    ];
    lines.push(cells.map(csvEscape).join(","));
  }
  return (bom ? "\uFEFF" : "") + lines.join("\r\n") + "\r\n";
}

/* --------------------------------- XLSX ---------------------------------- */

function xmlEscape(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function colLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

export function dateToSerial(iso: string): number | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const utc = Date.UTC(y, mo - 1, d);
  if (!Number.isFinite(utc)) return null;
  return Math.round((utc - Date.UTC(1899, 11, 30)) / 86400000);
}

function inlineStringCell(ref: string, value: string, style = 0): string {
  const s = style ? ` s="${style}"` : "";
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

function numberCell(ref: string, value: number, style: number): string {
  return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
}

function buildSheetXml(rows: Transaction[]): string {
  const exportRows = buildExportRows(rows);
  const lastRow = exportRows.length + 1;
  const parts: string[] = [];
  parts.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
  parts.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">');
  parts.push(`<dimension ref="A1:H${lastRow}"/>`);
  parts.push('<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>');
  parts.push('<sheetFormatPr defaultRowHeight="15"/>');
  parts.push(
    '<cols><col min="1" max="1" width="12" customWidth="1"/><col min="2" max="2" width="46" customWidth="1"/>' +
      '<col min="3" max="6" width="14" customWidth="1"/><col min="7" max="7" width="7" customWidth="1"/>' +
      '<col min="8" max="8" width="30" customWidth="1"/></cols>',
  );
  parts.push("<sheetData>");
  // Header row (style 1: bold + fill)
  const headerCells = EXPORT_COLUMNS.map((name, i) => inlineStringCell(`${colLetter(i)}1`, name, 1)).join("");
  parts.push(`<row r="1">${headerCells}</row>`);

  exportRows.forEach((row, idx) => {
    const r = idx + 2;
    const cells: string[] = [];
    const serial = row.date ? dateToSerial(row.date) : null;
    if (serial !== null) cells.push(numberCell(`A${r}`, serial, 2));
    else if (row.date) cells.push(inlineStringCell(`A${r}`, row.date, 0));
    if (row.description) cells.push(inlineStringCell(`B${r}`, row.description, 0));
    if (row.amount !== null) cells.push(numberCell(`C${r}`, row.amount, 3));
    if (row.balance !== null) cells.push(numberCell(`D${r}`, row.balance, 3));
    if (row.debit !== null) cells.push(numberCell(`E${r}`, row.debit, 3));
    if (row.credit !== null) cells.push(numberCell(`F${r}`, row.credit, 3));
    cells.push(numberCell(`G${r}`, row.page, 4));
    if (row.warnings) cells.push(inlineStringCell(`H${r}`, row.warnings, 0));
    parts.push(`<row r="${r}">${cells.join("")}</row>`);
  });
  parts.push("</sheetData>");
  parts.push(`<autoFilter ref="A1:H${lastRow}"/>`);
  parts.push("</worksheet>");
  return parts.join("");
}

const STYLES_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>' +
  '<fonts count="2">' +
  '<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
  '<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
  "</fonts>" +
  '<fills count="3">' +
  '<fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE7E6E6"/><bgColor indexed="64"/></patternFill></fill>' +
  "</fills>" +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="5">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  "</cellXfs>" +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  "</styleSheet>";

const CONTENT_TYPES_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
  '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
  '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
  "</Types>";

const ROOT_RELS_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
  "</Relationships>";

const WORKBOOK_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
  '<sheets><sheet name="Transactions" sheetId="1" r:id="rId1"/></sheets>' +
  "</workbook>";

const WORKBOOK_RELS_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
  '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
  "</Relationships>";

/**
 * Build a real .xlsx workbook (OOXML zipped with jszip) with a header row,
 * numeric amount/balance cells and real date cells (serial number + date style).
 * Descriptions are stored as inline strings, so text starting with "=" never
 * becomes a formula.
 */
export async function buildXlsx(rows: Transaction[]): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES_XML);
  zip.file("_rels/.rels", ROOT_RELS_XML);
  zip.file("xl/workbook.xml", WORKBOOK_XML);
  zip.file("xl/_rels/workbook.xml.rels", WORKBOOK_RELS_XML);
  zip.file("xl/styles.xml", STYLES_XML);
  zip.file("xl/worksheets/sheet1.xml", buildSheetXml(rows));
  const out = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return out;
}
