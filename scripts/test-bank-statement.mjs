/**
 * Tests for the Bank Statement Converter (src/lib/bank-statement/*).
 *
 * Builds synthetic statement PDFs in memory with pdf-lib and extracts them
 * with the same pdf.js library the browser tool loads, so the full
 * PDF -> layout reconstruction -> transactions -> CSV/XLSX path is exercised
 * without any real bank data or network access.
 *
 * Run: node scripts/test-bank-statement.mjs
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import JSZip from "jszip";
import {
  parseStatement,
  viewportItemsToRaw,
  parseAmountToken,
  resolveDateToken,
  parseDateText,
  reconstructLines,
} from "../src/lib/bank-statement/parse.ts";
import { inferDirections, computeBalanceCheck } from "../src/lib/bank-statement/balance.ts";
import {
  applyRowEdit,
  deleteRow,
  recheckBalance,
  parseSignedAmountInput,
} from "../src/lib/bank-statement/rows.ts";
import {
  buildCsv,
  buildExportRows,
  buildXlsx,
  dateToSerial,
  EXPORT_COLUMNS,
  sanitizeCsvText,
} from "../src/lib/bank-statement/export.ts";
import {
  buildPrivacyReport,
  createEventGate,
  eventsForExport,
  eventsForParseError,
  eventsForParseSuccess,
} from "../src/lib/bank-statement/analytics.ts";
import { buildSampleStatementPdf } from "../src/lib/bank-statement/demo.ts";
import {
  extractStatementPages,
  loadPdfDocument,
  MAX_PAGES,
  MAX_PDF_BYTES,
} from "../src/lib/bank-statement/pdf-extract.ts";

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

/* ----------------------------- pdf.js helpers ----------------------------- */

async function extractPages(bytes) {
  const doc = await pdfjs.getDocument({
    data: bytes.slice(),
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
  }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    pages.push({
      pageNumber: n,
      width: viewport.width,
      height: viewport.height,
      items: viewportItemsToRaw(tc.items, viewport.height),
    });
  }
  await doc.destroy();
  return pages;
}

async function parsePdf(bytes) {
  const pages = await extractPages(bytes);
  return { pages, outcome: parseStatement(pages) };
}

/* -------------------------- synthetic PDF builder ------------------------- */

const DEFAULT_COLUMNS = [
  { key: "date", label: "Date", x: 40, align: "left" },
  { key: "desc", label: "Description", x: 120, align: "left" },
  { key: "debit", label: "Debit", right: 384, align: "right" },
  { key: "credit", label: "Credit", right: 468, align: "right" },
  { key: "balance", label: "Balance", right: 552, align: "right" },
];

/**
 * @param {{
 *   columns?: Array<{key:string,label:string,x?:number,right?:number,align:'left'|'right'}>,
 *   headerLines?: string[],
 *   title?: string[],
 *   opening?: string|null,
 *   openingLabel?: string,
 *   closing?: string|null,
 *   rows?: Array<Record<string, string|null|undefined> & {cont?: string[]}>,
 *   footers?: string[],
 *   pageNumbers?: boolean,
 *   headerRepeat?: boolean,
 *   breakAfterRow?: number|null,
 *   bottomText?: string[],
 * }} opts
 */
async function makeTablePdf(opts = {}) {
  const {
    columns = DEFAULT_COLUMNS,
    title = ["TEST BANK", "Statement Period: 01/01/2024 - 01/31/2024"],
    opening = null,
    openingLabel = "Opening Balance",
    closing = null,
    rows = [],
    footers = ["Member FDIC - Equal Housing Lender"],
    pageNumbers = true,
    headerRepeat = true,
    breakAfterRow = null,
    bottomText = [],
  } = opts;

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const color = rgb(0, 0, 0);

  const drawText = (page, text, x, y, size = 10, f = font) => {
    page.drawText(text, { x, y, size, font: f, color });
  };
  const drawRight = (page, text, rightX, y, size = 10, f = font) => {
    const w = f.widthOfTextAtSize(text, size);
    page.drawText(text, { x: rightX - w, y, size, font: f, color });
  };
  const drawCell = (page, col, text, y) => {
    if (text === null || text === undefined || text === "") return;
    if (col.align === "right") drawRight(page, String(text), col.right, y, 10);
    else drawText(page, String(text), col.x, y, 10);
  };
  const balanceCol = columns.find((c) => c.key === "balance") ?? [...columns].reverse().find((c) => c.align === "right");
  const descCol = columns.find((c) => c.key === "desc");

  const newPage = () => {
    const page = doc.addPage([612, 792]);
    let y = 752;
    for (const line of title) {
      drawText(page, line, 40, y, line === title[0] ? 12 : 9, line === title[0] ? bold : font);
      y -= 14;
    }
    y -= 8;
    for (const col of columns) {
      if (col.align === "right") drawRight(page, col.label, col.right, y, 9, bold);
      else drawText(page, col.label, col.x, y, 9, bold);
    }
    return { page, y: y - 24 };
  };

  let { page, y } = newPage();
  if (opening !== null && balanceCol) {
    drawText(page, openingLabel, descCol?.x ?? 120, y, 10);
    drawCell(page, balanceCol, opening, y);
    y -= 20;
  }

  let rowsOnPage = 0;
  let breakDone = false;
  rows.forEach((row, idx) => {
    if (breakAfterRow !== null && !breakDone && idx > breakAfterRow) {
      breakDone = true;
      if (!headerRepeat) {
        page = doc.addPage([612, 792]);
        y = 730;
      } else {
        ({ page, y } = newPage());
      }
      rowsOnPage = 0;
    }
    for (const col of columns) {
      drawCell(page, col, row[col.key], y);
    }
    y -= 18;
    rowsOnPage++;
    if (row.cont) {
      for (const extra of row.cont) {
        drawText(page, extra, descCol?.x ?? 120, y, 10);
        y -= 14;
      }
    }
  });

  if (closing !== null && balanceCol) {
    y -= 2;
    drawText(page, "Closing Balance", descCol?.x ?? 120, y, 10, bold);
    drawCell(page, balanceCol, closing, y);
    y -= 18;
  }
  for (const line of bottomText) {
    drawText(page, line, 40, y, 9);
    y -= 12;
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    let fy = 58;
    for (const line of footers) {
      drawText(p, line, 40, fy, 8);
      fy -= 11;
    }
    if (pageNumbers) drawRight(p, `Page ${i + 1} of ${pages.length}`, 552, 34, 8);
  });

  return doc.save();
}

/* ------------------------------- date tests ------------------------------- */

test("dates: month-first, day-first, dotted and ISO formats", () => {
  const ctx = { order: null, year: null };
  assert.equal(resolveDateToken("01/15/2024 Coffee", ctx).iso, "2024-01-15");
  assert.deepEqual(resolveDateToken("01/15/2024 Coffee", ctx).warnings, []);
  assert.equal(resolveDateToken("01/15/2024 Coffee", ctx).rest, "Coffee");
  assert.equal(resolveDateToken("13/01/2024", ctx).iso, "2024-01-13");
  assert.equal(resolveDateToken("15.01.2024", ctx).iso, "2024-01-15");
  assert.equal(resolveDateToken("2024-01-15", ctx).iso, "2024-01-15");
  assert.equal(resolveDateToken("15 Jan 2024", ctx).iso, "2024-01-15");
  assert.equal(resolveDateToken("January 15, 2024", ctx).iso, "2024-01-15");
  assert.equal(resolveDateToken("1/5/24", ctx).iso, "2024-01-05");
  assert.equal(resolveDateToken("02/30/2024", ctx), null);
  assert.equal(resolveDateToken("Hello", ctx), null);
});

test("dates: ambiguous order is flagged and resolved by document order", () => {
  const ctx = { order: null, year: null };
  const r = resolveDateToken("03/04/2024", ctx);
  assert.equal(r.iso, "2024-03-04");
  assert.equal(r.altIso, "2024-04-03");
  assert.deepEqual(r.warnings, ["ambiguous_date"]);

  const dmy = resolveDateToken("03/04/2024", { order: "dmy", year: null });
  assert.equal(dmy.iso, "2024-04-03");
  assert.deepEqual(dmy.warnings, []);
});

test("dates: yearless dates use the document year", () => {
  const r = resolveDateToken("01/15 Coffee", { order: null, year: 2024 });
  assert.equal(r.iso, "2024-01-15");
  assert.deepEqual(r.warnings, ["year_inferred"]);
  const missing = resolveDateToken("01/15 Coffee", { order: null, year: null });
  assert.equal(missing.iso, null);
  assert.deepEqual(missing.warnings, ["date_parse_failed"]);
});

test("dates: editing parser rejects trailing junk and invalid calendar dates", () => {
  assert.equal(parseDateText("2024-02-29").iso, "2024-02-29");
  assert.equal(parseDateText("2023-02-29").iso, null);
  assert.equal(parseDateText("2024-01-15 xyz").iso, null);
  assert.equal(parseDateText("").iso, null);
});

/* ------------------------------ amount tests ------------------------------ */

test("amounts: currency symbols, separators, negatives and CR/DR markers", () => {
  assert.equal(parseAmountToken("1,234.56").value, 1234.56);
  assert.equal(parseAmountToken("$1,234.56").value, 1234.56);
  assert.equal(parseAmountToken("(45.00)").value, -45);
  assert.equal(parseAmountToken("45.00-").value, -45);
  assert.equal(parseAmountToken("-12.50").value, -12.5);
  assert.equal(parseAmountToken("1.234,56").value, 1234.56);
  assert.equal(parseAmountToken("1 234,56").value, 1234.56);
  assert.equal(parseAmountToken("USD 99.95").value, 99.95);
  assert.equal(parseAmountToken("0.500").value, 0.5);
  const dr = parseAmountToken("12.50 DR");
  assert.equal(dr.value, 12.5);
  assert.equal(dr.marker, "DR");
  assert.equal(parseAmountToken("100.00CR").marker, "CR");
  const amb = parseAmountToken("1.234");
  assert.equal(amb.value, 1234);
  assert.equal(amb.ambiguous, true);
});

test("amounts: non-amount cells are rejected", () => {
  assert.equal(parseAmountToken("Coffee Shop"), null);
  assert.equal(parseAmountToken("01/15/2024"), null);
  assert.equal(parseAmountToken(""), null);
  assert.equal(parseAmountToken("12.50.75.9x"), null);
  assert.equal(parseAmountToken("REF 1234"), null);
});

/* ------------------------- demo statement end-to-end ----------------------- */

test("demo PDF: two pages, repeated header/footer filtered, 36 rows, balance ok", async () => {
  const bytes = await buildSampleStatementPdf();
  const { pages, outcome } = await parsePdf(bytes);
  assert.equal(pages.length, 2);
  assert.equal(outcome.ok, true);
  const result = outcome.result;
  assert.equal(result.pageCount, 2);
  assert.equal(result.transactions.length, 36);
  assert.equal(result.headerFound, true);
  assert.equal(result.columnsInferred, false);
  assert.ok(result.headerFooterLineCount > 0, "header/footer lines should be filtered");
  assert.equal(result.openingBalance, 2450);
  const r2 = (n) => Math.round(n * 100) / 100;
  const expectedCredits = r2(1850 + 24.99 + 65 + 1.23 + 200 + 3.75);
  const expectedDebits = r2(
    54.2 + 132.4 + 4.75 + 18.99 + 39 + 500 + 27.45 + 46.3 + 41.3 + 14.99 + 12.5 + 23.1 + 8.4 + 12 + 55 + 21.75 + 100 + 62.35 +
    62.4 + 89.9 + 145 + 28 + 17.35 + 33.2 + 76.8 + 19.5 + 120 + 42.15 + 10.99 + 25,
  );
  assert.equal(result.balance.status, "ok");
  assert.equal(result.balance.opening, 2450);
  assert.equal(result.balance.credits, expectedCredits);
  assert.equal(result.balance.debits, expectedDebits);
  assert.equal(result.balance.difference, 0);
  assert.equal(result.balance.closing, 2750.2);
  assert.equal(result.transactions.every((t) => t.warnings.length === 0), true, "demo rows should be warning-free");
  assert.equal(result.transactions[0].date, "2024-01-03");
  assert.equal(result.transactions[0].signedAmount, -54.2);
  assert.equal(result.transactions[1].signedAmount, 1850);
  assert.equal(result.transactions[1].direction, "credit");
  // Wrapped description continuation (third row: Electric Utility - Auto-Pay)
  assert.ok(result.transactions[2].description.includes("Account 4471-0092"));
  assert.equal(result.transactions[2].lineIds.length, 2);
  assert.ok(result.transactions[2].sources.length === 2);
  // No header/footer text leaked into descriptions
  for (const t of result.transactions) {
    assert.ok(!/NORTHWIND COMMUNITY BANK/.test(t.description));
    assert.ok(!/Page \d+ of \d+/.test(t.description));
    assert.ok(!/Member FDIC/.test(t.description));
    assert.ok(!/Sample document generated/.test(t.description));
  }
  // Both pages contributed rows, period text extracted
  assert.ok(result.transactions.some((t) => t.page === 1));
  assert.ok(result.transactions.some((t) => t.page === 2));
  assert.ok(result.periodText.includes("01/01/2024"));
  assert.equal(result.balance.chainMismatches, 0);
});

test("demo PDF: source boxes map back to PDF coordinates", async () => {
  const bytes = await buildSampleStatementPdf();
  const pages = await extractPages(bytes);
  const lines = reconstructLines(pages[0]);
  const dateLine = lines.find((l) => l.text.startsWith("01/03/2024"));
  assert.ok(dateLine, "expected a reconstructed line for the first row");
  assert.ok(dateLine.box.x >= 35 && dateLine.box.x <= 45);
  assert.ok(dateLine.box.y > 50 && dateLine.box.y < 200);
  assert.ok(dateLine.box.w > 200);
  // Cells are split by column gaps
  assert.ok(dateLine.cells.length >= 4);
  assert.equal(dateLine.cells[0].text, "01/03/2024");
});

/* --------------------------- table layout variants ------------------------ */

test("single Amount + Balance column: direction inferred from balance chain", async () => {
  const bytes = await makeTablePdf({
    columns: [
      { key: "date", label: "Date", x: 40, align: "left" },
      { key: "desc", label: "Description", x: 120, align: "left" },
      { key: "amount", label: "Amount", right: 468, align: "right" },
      { key: "balance", label: "Balance", right: 552, align: "right" },
    ],
    opening: "1,000.00",
    closing: "1,034.50",
    rows: [
      { date: "18/01/2024", desc: "Deposit", amount: "100.00", balance: "1,100.00" },
      { date: "19/01/2024", desc: "Card Payment", amount: "(40.00)", balance: "1,060.00" },
      { date: "20/01/2024", desc: "Refund", amount: "25.50", balance: "1,085.50" },
      { date: "21/01/2024", desc: "Transfer Out", amount: "-51.00", balance: "1,034.50" },
    ],
  });
  const { outcome } = await parsePdf(bytes);
  assert.equal(outcome.ok, true);
  const { transactions, balance } = outcome.result;
  assert.equal(transactions.length, 4);
  assert.equal(transactions[0].direction, "credit");
  assert.equal(transactions[0].signedAmount, 100);
  assert.ok(!transactions[0].warnings.includes("direction_ambiguous"));
  assert.equal(transactions[1].direction, "debit");
  assert.equal(transactions[1].signedAmount, -40);
  assert.equal(transactions[2].direction, "credit");
  assert.equal(transactions[3].direction, "debit");
  assert.equal(balance.status, "ok");
  assert.equal(balance.opening, 1000);
  assert.equal(balance.closing, 1034.5);
});

test("columns without a header: heuristics apply and columns_inferred warning is added", async () => {
  const bytes = await makeTablePdf({
    columns: [
      { key: "date", label: "", x: 40, align: "left" },
      { key: "desc", label: "", x: 120, align: "left" },
      { key: "debit", label: "", right: 384, align: "right" },
      { key: "credit", label: "", right: 468, align: "right" },
      { key: "balance", label: "", right: 552, align: "right" },
    ],
    opening: "100.00",
    closing: "150.00",
    rows: [
      { date: "01/15/2024", desc: "Salary", credit: "100.00", balance: "200.00" },
      { date: "01/16/2024", desc: "Rent", debit: "50.00", balance: "150.00" },
    ],
  });
  const { outcome } = await parsePdf(bytes);
  assert.equal(outcome.ok, true);
  const r = outcome.result;
  assert.equal(r.headerFound, false);
  assert.equal(r.columnsInferred, true);
  assert.equal(r.transactions.length, 2);
  assert.ok(r.transactions.every((t) => t.warnings.includes("columns_inferred")));
  assert.equal(r.transactions[0].direction, "credit");
  assert.equal(r.transactions[1].direction, "debit");
  assert.equal(r.balance.status, "ok");
});

test("ambiguous dates without any hint keep a warning and an alternate date", async () => {
  const bytes = await makeTablePdf({
    opening: "100.00",
    closing: "90.00",
    rows: [
      { date: "03/04/2024", desc: "Shop A", debit: "10.00", balance: "90.00" },
    ],
  });
  const { outcome } = await parsePdf(bytes);
  assert.equal(outcome.ok, true);
  const tx = outcome.result.transactions[0];
  assert.equal(tx.date, "2024-03-04");
  assert.equal(tx.dateAlt, "2024-04-03");
  assert.ok(tx.warnings.includes("ambiguous_date"));
  assert.equal(outcome.result.balance.status, "ok");
});

test("balance mismatch is reported with a signed difference", async () => {
  const bytes = await makeTablePdf({
    opening: "100.00",
    closing: "80.00",
    rows: [
      { date: "01/15/2024", desc: "Shop A", debit: "10.00", balance: "90.00" },
      { date: "01/16/2024", desc: "Shop B", debit: "5.00", balance: "85.00" },
    ],
  });
  const { outcome } = await parsePdf(bytes);
  assert.equal(outcome.ok, true);
  const b = outcome.result.balance;
  assert.equal(b.status, "mismatch");
  assert.equal(b.expectedClosing, 85);
  assert.equal(b.closing, 80);
  assert.equal(b.difference, 5);
});

test("multi-page statement with cross-page continuation and repeated headers", async () => {
  const bytes = await makeTablePdf({
    opening: "500.00",
    closing: "470.00",
    breakAfterRow: 1,
    rows: [
      { date: "01/15/2024", desc: "Shop A", debit: "10.00", balance: "490.00" },
      { date: "01/16/2024", desc: "Big Purchase", cont: ["Invoice 8821"], balance: "470.00" },
      { date: "01/17/2024", desc: "Second Page Row", debit: "20.00", balance: "470.00" },
    ],
  });
  const { outcome } = await parsePdf(bytes);
  assert.equal(outcome.ok, true);
  const r = outcome.result;
  assert.equal(r.pageCount, 2);
  assert.equal(r.transactions.length, 3);
  assert.ok(r.headerFooterLineCount > 0);
  assert.ok(r.transactions[1].description.includes("Invoice 8821"));
  assert.equal(r.transactions[2].page, 2);
  // No repeated header/footer strings in descriptions
  for (const t of r.transactions) {
    assert.ok(!/TEST BANK/.test(t.description), `header leaked: ${t.description}`);
    assert.ok(!/Statement Period/.test(t.description));
    assert.ok(!/Member FDIC/.test(t.description));
    assert.ok(!/Page \d of \d/.test(t.description));
    assert.ok(!/^Date\b/.test(t.description));
  }
});

test("amount split across a page break: dated line on page 1, amount on page 2", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const color = rgb(0, 0, 0);
  const p1 = doc.addPage([612, 792]);
  p1.drawText("TEST BANK", { x: 40, y: 752, size: 12, font, color });
  p1.drawText("Date", { x: 40, y: 700, size: 9, font, color });
  p1.drawText("Description", { x: 120, y: 700, size: 9, font, color });
  p1.drawText("Debit", { x: 360, y: 700, size: 9, font, color });
  p1.drawText("Balance", { x: 500, y: 700, size: 9, font, color });
  p1.drawText("Opening Balance", { x: 120, y: 678, size: 10, font, color });
  p1.drawText("100.00", { x: 510, y: 678, size: 10, font, color });
  p1.drawText("01/15/2024", { x: 40, y: 656, size: 10, font, color });
  p1.drawText("Long Description Row", { x: 120, y: 656, size: 10, font, color });
  p1.drawText("Page 1 of 2", { x: 270, y: 34, size: 8, font, color });
  const p2 = doc.addPage([612, 792]);
  p2.drawText("TEST BANK", { x: 40, y: 752, size: 12, font, color });
  p2.drawText("Date", { x: 40, y: 700, size: 9, font, color });
  p2.drawText("Description", { x: 120, y: 700, size: 9, font, color });
  p2.drawText("Debit", { x: 360, y: 700, size: 9, font, color });
  p2.drawText("Balance", { x: 500, y: 700, size: 9, font, color });
  p2.drawText("continued note", { x: 120, y: 678, size: 10, font, color });
  p2.drawText("25.00", { x: 350, y: 656, size: 10, font, color });
  p2.drawText("75.00", { x: 510, y: 656, size: 10, font, color });
  p2.drawText("Closing Balance", { x: 120, y: 638, size: 10, font, color });
  p2.drawText("75.00", { x: 510, y: 638, size: 10, font, color });
  p2.drawText("Page 2 of 2", { x: 270, y: 34, size: 8, font, color });
  const bytes = await doc.save();
  const { outcome } = await parsePdf(bytes);
  assert.equal(outcome.ok, true);
  const r = outcome.result;
  assert.equal(r.transactions.length, 1);
  const tx = r.transactions[0];
  assert.equal(tx.date, "2024-01-15");
  assert.equal(tx.signedAmount, -25);
  assert.ok(tx.description.includes("continued note"));
  assert.equal(r.balance.status, "ok");
});

test("scanned/blank PDFs are reported as no_text; text-only PDFs as no_transactions", async () => {
  const blank = await PDFDocument.create();
  blank.addPage([612, 792]);
  blank.addPage([612, 792]);
  const blankBytes = await blank.save();
  const analyzed = await parsePdf(blankBytes);
  assert.equal(analyzed.outcome.ok, false);
  assert.equal(analyzed.outcome.code, "no_text");

  const textOnly = await PDFDocument.create();
  const font = await textOnly.embedFont(StandardFonts.Helvetica);
  const page = textOnly.addPage([612, 792]);
  page.drawText("This document has text but no transactions at all.", { x: 40, y: 700, size: 10, font });
  const textBytes = await textOnly.save();
  const analyzed2 = await parsePdf(textBytes);
  assert.equal(analyzed2.outcome.ok, false);
  assert.equal(analyzed2.outcome.code, "no_transactions");
});

test("undated amount row is surfaced with a date warning instead of being dropped", async () => {
  const bytes = await makeTablePdf({
    opening: "100.00",
    closing: "80.00",
    rows: [
      { date: "", desc: "Mystery Fee", debit: "20.00", balance: "80.00" },
    ],
  });
  const { outcome } = await parsePdf(bytes);
  assert.equal(outcome.ok, true);
  const tx = outcome.result.transactions[0];
  assert.equal(tx.date, null);
  assert.ok(tx.warnings.includes("date_parse_failed"));
  assert.equal(tx.signedAmount, -20);
  assert.equal(outcome.result.balance.status, "ok");
});

/* ------------------------------- edit tests ------------------------------- */

test("row edits update warnings, balance check and totals; delete removes rows", async () => {
  const bytes = await makeTablePdf({
    opening: "100.00",
    closing: "90.00",
    rows: [{ date: "03/04/2024", desc: "Shop A", debit: "10.00", balance: "90.00" }],
  });
  const { outcome } = await parsePdf(bytes);
  let rows = outcome.result.transactions;
  const base = outcome.result.balance;

  // Fix the ambiguous date and description
  rows = applyRowEdit(rows, rows[0].id, { date: "2024-04-03", description: "Shop A (edited)" });
  assert.equal(rows[0].date, "2024-04-03");
  assert.equal(rows[0].description, "Shop A (edited)");
  assert.ok(!rows[0].warnings.includes("ambiguous_date"));
  assert.equal(rows[0].edited, true);

  // Flip the amount sign -> balance mismatch
  rows = applyRowEdit(rows, rows[0].id, { signedAmount: 10 });
  assert.equal(rows[0].direction, "credit");
  assert.equal(rows[0].signedAmount, 10);
  const afterFlip = recheckBalance(rows, base);
  assert.equal(afterFlip.status, "mismatch");
  assert.equal(afterFlip.difference, 20);

  // Invalid date input flags the row
  rows = applyRowEdit(rows, rows[0].id, { date: "not-a-date" });
  assert.equal(rows[0].date, null);
  assert.ok(rows[0].warnings.includes("date_parse_failed"));

  // Null amount clears direction and flags missing_amount
  rows = applyRowEdit(rows, rows[0].id, { signedAmount: null });
  assert.equal(rows[0].amount, null);
  assert.ok(rows[0].warnings.includes("missing_amount"));
  assert.equal(recheckBalance(rows, base).status, "incomplete");

  // Delete leaves zero rows
  rows = deleteRow(rows, rows[0].id);
  assert.equal(rows.length, 0);

  assert.equal(parseSignedAmountInput("-12.50"), -12.5);
  assert.equal(parseSignedAmountInput("1,200.00"), 1200);
  assert.equal(parseSignedAmountInput("abc"), null);
});

test("inferDirections derives a missing opening balance", () => {
  const rows = [
    {
      id: "t1", page: 1, lineIds: [], date: "2024-01-15", dateAlt: null, rawDate: "01/15/2024",
      description: "Deposit", debit: null, credit: 100, amount: 100, signedAmount: 100, direction: "credit",
      balance: 1100, warnings: [], sources: [],
    },
  ];
  const inferred = inferDirections(rows, null);
  assert.equal(inferred.derivedOpening, 1000);
  const check = computeBalanceCheck(inferred.rows, { opening: 1000, closing: 1100, openingDerived: true });
  assert.equal(check.status, "ok");
  assert.equal(check.openingDerived, true);
});

/* ------------------------------ export tests ------------------------------ */

function mkTx(overrides) {
  return {
    id: "t1", page: 1, lineIds: [], date: "2024-01-15", dateAlt: null, rawDate: "01/15/2024",
    description: "Coffee", debit: 12.5, credit: null, amount: 12.5, signedAmount: -12.5,
    direction: "debit", balance: 100, warnings: [], sources: [], ...overrides,
  };
}

test("CSV: BOM, CRLF, negative numbers preserved, formula injection neutralised", () => {
  const rows = [
    mkTx({ id: "t1", description: "Coffee, \"Large\"" }),
    mkTx({ id: "t2", description: "=SUM(A1:A2)", signedAmount: 12.5, direction: "credit", amount: 12.5, debit: null, credit: 12.5 }),
    mkTx({ id: "t3", description: "+cmd|' /C calc'!A0" }),
    mkTx({ id: "t4", description: "@evil" }),
    mkTx({ id: "t5", description: "-50 opening" }),
    mkTx({ id: "t6", description: "Café 银行 statement", date: null, signedAmount: null, amount: null, direction: null, debit: null, warnings: ["direction_ambiguous", "missing_amount"] }),
  ];
  const csv = buildCsv(rows);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("\r\n"));
  const lines = csv.slice(1).split("\r\n");
  assert.equal(lines[0], EXPORT_COLUMNS.join(","));
  assert.ok(lines[0].endsWith("Warnings"));
  // Quoted comma + escaped quotes
  assert.ok(lines[1].includes('"Coffee, ""Large"""'));
  // Negative number cell is NOT quoted or prefixed
  assert.ok(lines[1].includes(",-12.50,"));
  // Formula injection protected
  assert.ok(lines[2].includes("'=SUM(A1:A2)"));
  assert.ok(lines[3].includes("'+cmd|"));
  assert.ok(lines[4].includes("'@evil"));
  assert.ok(lines[5].includes("'-50 opening"));
  // Unicode preserved
  assert.ok(lines[6].includes("Café 银行 statement"));
  // Empty date + warning codes
  assert.ok(lines[6].includes("direction_ambiguous; missing_amount"));
  assert.equal(sanitizeCsvText("  =1+1"), "'=1+1");
  assert.equal(sanitizeCsvText("normal"), "normal");
});

test("XLSX: real workbook with typed cells, numeric amounts, date serials and no formulas", async () => {
  const rows = [
    mkTx({ id: "t1", description: "Coffee & Tea <test>" }),
    mkTx({ id: "t2", description: "=1+1", signedAmount: 12.5, direction: "credit", amount: 12.5, debit: null, credit: 12.5 }),
    mkTx({ id: "t3", description: "Café", date: null, signedAmount: null, amount: null, direction: null, debit: null, warnings: ["missing_amount"] }),
  ];
  const bytes = await buildXlsx(rows);
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(bytes[0], 0x50); // PK zip magic
  assert.equal(bytes[1], 0x4b);

  const zip = await JSZip.loadAsync(bytes);
  assert.ok(zip.file("[Content_Types].xml"));
  assert.ok(zip.file("_rels/.rels"));
  assert.ok(zip.file("xl/workbook.xml"));
  assert.ok(zip.file("xl/_rels/workbook.xml.rels"));
  assert.ok(zip.file("xl/styles.xml"));
  const sheet = await zip.file("xl/worksheets/sheet1.xml").async("string");
  const styles = await zip.file("xl/styles.xml").async("string");
  const workbook = await zip.file("xl/workbook.xml").async("string");

  assert.ok(workbook.includes('name="Transactions"'));
  assert.ok(styles.includes('formatCode="yyyy-mm-dd"'));
  assert.ok(sheet.includes('<dimension ref="A1:H4"/>'));
  assert.ok(sheet.includes("autoFilter"));
  // Header row uses inline strings
  assert.ok(sheet.includes('r="A1" s="1" t="inlineStr"'));
  // Date is a serial number cell with the date style (2024-01-15 -> 45306)
  assert.equal(dateToSerial("2024-01-15"), 45306);
  assert.equal(dateToSerial("2024-02-29"), 45351);
  assert.ok(sheet.includes('<c r="A2" s="2"><v>45306</v></c>'));
  // Amount is numeric (not text), negative debit preserved
  assert.ok(sheet.includes('<c r="C2" s="3"><v>-12.5</v></c>'));
  assert.ok(sheet.includes('<c r="F3" s="3"><v>12.5</v></c>'));
  // Description is an inline string with XML escaping and no formula tags
  assert.ok(sheet.includes("Coffee &amp; Tea &lt;test&gt;"));
  assert.ok(sheet.includes("=1+1"));
  assert.ok(!sheet.includes("<f>"), "inline strings must never create formula cells");
  // Missing date row skips column A but still has Description and Page
  assert.ok(sheet.includes('<c r="B4" t="inlineStr">'));
  assert.ok(sheet.includes('<c r="G4" s="4"><v>1</v></c>'));
});

test("export rows mirror the editable table (single source for CSV and XLSX)", () => {
  const rows = [mkTx({ id: "t1" })];
  const exportRows = buildExportRows(rows);
  assert.equal(exportRows.length, 1);
  assert.equal(exportRows[0].amount, -12.5);
  assert.equal(exportRows[0].debit, 12.5);
  assert.equal(exportRows[0].page, 1);
});

/* ---------------------------- analytics tests ----------------------------- */

test("privacy report and events contain no statement content", async () => {
  const bytes = await buildSampleStatementPdf();
  const { outcome } = await parsePdf(bytes);
  assert.equal(outcome.ok, true);
  const report = buildPrivacyReport(outcome.result, { editedRows: 2, passwordUsed: true });
  assert.equal(report.pages, 2);
  assert.equal(report.rows, 36);
  assert.equal(report.creditRows, 6);
  assert.equal(report.debitRows, 30);
  assert.equal(report.balance, "ok");
  assert.equal(report.editedRows, 2);
  assert.equal(report.passwordUsed, true);
  assert.equal(report.warningTotal, 0);

  const events = [
    ...eventsForParseSuccess(report),
    ...eventsForExport("csv", report),
    ...eventsForExport("xlsx", report),
    ...eventsForParseError("no_text"),
  ];
  const serialized = JSON.stringify(events);
  for (const needle of ["Coffee", "Grocery", "Payroll", "Account 4471", "2450", "3522", "sample-bank", ".pdf", "2024-01-03"]) {
    assert.ok(!serialized.includes(needle), `analytics leaked "${needle}"`);
  }
  assert.deepEqual(
    Object.keys(report).sort(),
    [
      "balance", "columnsInferred", "creditRows", "debitRows", "editedRows",
      "headerFound", "pages", "passwordUsed", "rows", "unknownDirectionRows",
      "warningCodes", "warningTotal",
    ].sort(),
  );
  const gate = createEventGate();
  assert.equal(gate.once("export"), true);
  assert.equal(gate.once("export"), false);
});

/* --------------------------- budget & guard tests ------------------------- */

test("pdf-extract guards: empty, too large, too many pages, aborted", async () => {
  const empty = await loadPdfDocument(new ArrayBuffer(0));
  assert.equal(empty.ok, false);
  assert.equal(empty.code, "empty");

  const big = new ArrayBuffer(MAX_PDF_BYTES + 1);
  const tooBig = await loadPdfDocument(big);
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.code, "too_large");

  const fakePages = {
    numPages: MAX_PAGES + 1,
    async getPage() { throw new Error("should not be called"); },
  };
  const tooMany = await extractStatementPages({ doc: fakePages, pageCount: MAX_PAGES + 1 });
  assert.equal(tooMany.ok, false);
  assert.equal(tooMany.code, "too_many_pages");

  const controller = new AbortController();
  controller.abort();
  const fakeOk = {
    numPages: 2,
    async getPage() {
      return {
        getViewport: () => ({ width: 612, height: 792 }),
        getTextContent: async () => ({ items: [{ str: "Hello", transform: [1, 0, 0, 1, 10, 700], width: 20, height: 10 }] }),
        cleanup() {},
      };
    },
  };
  const aborted = await extractStatementPages({ doc: fakeOk, pageCount: 2 }, { signal: controller.signal });
  assert.equal(aborted.ok, false);
  assert.equal(aborted.code, "aborted");

  const progress = [];
  const okRes = await extractStatementPages({ doc: fakeOk, pageCount: 2 }, { onProgress: (n, total) => progress.push([n, total]) });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.pages.length, 2);
  assert.deepEqual(progress, [[1, 2], [2, 2]]);
  assert.equal(okRes.pages[0].items[0].y, 792 - 700);
});

/* ------------------------- wiring & i18n checks --------------------------- */

test("page, layout, directory and messages are wired consistently", () => {
  const root = process.cwd();
  const slug = "bank-statement-converter";
  const pagePath = `${root}/src/app/[locale]/tools/${slug}/page.tsx`;
  const layoutPath = `${root}/src/app/[locale]/tools/${slug}/layout.tsx`;
  assert.ok(existsSync(pagePath), "page.tsx missing");
  assert.ok(existsSync(layoutPath), "layout.tsx missing");
  const page = readFileSync(pagePath, "utf8");
  const layout = readFileSync(layoutPath, "utf8");
  assert.ok(page.includes(`slug="${slug}"`));
  assert.ok(page.includes("ToolLayout"));
  assert.ok(page.includes("bank-statement/parse.ts"));
  for (const snippet of ["en:", "es:", "zh:", "ja:", "ko:", "ru:", '"x-default"']) {
    assert.ok(layout.includes(snippet), `layout missing hreflang ${snippet}`);
  }
  assert.ok(layout.includes(`ToolMessages slug="${slug}"`));

  const directory = readFileSync(`${root}/src/data/tool-directory.ts`, "utf8");
  assert.ok(directory.includes(`"${slug}"`), "tool missing from directory");
  const ymyl = readFileSync(`${root}/src/data/ymyl-tools.ts`, "utf8");
  assert.ok(ymyl.includes(`"${slug}": "financial"`), "finance tool missing from YMYL list");

  for (const loc of ["en", "zh", "ja", "ko", "ru", "es", "de", "fr", "pt"]) {
    const msgs = JSON.parse(readFileSync(`${root}/messages/${loc}.json`, "utf8"));
    assert.ok(msgs.home.tools[slug]?.name, `${loc}: home.tools entry missing`);
    assert.ok(msgs.home.tools[slug]?.description, `${loc}: home.tools description missing`);
    const tool = msgs.tools[slug];
    assert.ok(tool, `${loc}: tools.${slug} block missing`);
    assert.ok(tool.metadata?.title && tool.metadata?.description, `${loc}: metadata missing`);
    assert.ok(tool.title && tool.description, `${loc}: title/description missing`);
    assert.ok(Array.isArray(tool.faqs) && tool.faqs.length >= 4, `${loc}: faqs missing`);
    assert.ok(tool.faqs.every((f) => f.question && f.answer), `${loc}: faqs must use question/answer`);
    assert.ok(tool.guide?.howTo?.items?.length >= 3, `${loc}: howTo guide missing`);
    assert.ok(tool.guide?.intro?.title && tool.guide?.intro?.paragraphs?.length, `${loc}: guide intro missing`);
    assert.ok(Array.isArray(tool.relatedTools) && tool.relatedTools.length >= 2, `${loc}: relatedTools missing`);
    for (const rel of tool.relatedTools) {
      const target = rel.href.replace(/^\/tools\//, "");
      assert.ok(existsSync(`${root}/src/app/[locale]/tools/${target}/page.tsx`), `${loc}: broken related tool ${rel.href}`);
    }
    for (const key of ["buttons", "labels", "errors", "warnings", "balance", "table", "privacy"]) {
      assert.ok(tool[key] && typeof tool[key] === "object", `${loc}: missing ${key} block`);
    }
  }
});

test("messages have no MISSING_MESSAGE secrets and guide claims stay accurate", () => {
  const en = JSON.parse(readFileSync(`${process.cwd()}/messages/en.json`, "utf8"));
  const tool = en.tools["bank-statement-converter"];
  const flat = JSON.stringify(tool).toLowerCase();
  // The tool must not promise OCR or a page paywall in V1
  assert.ok(flat.includes("ocr"), "FAQ/guide should mention OCR limitations");
  assert.ok(!flat.includes("unlimited pages"), "must not overpromise");
  const labels = JSON.stringify(tool).toLowerCase();
  assert.ok(labels.includes("not affiliated"), "independent-tool disclaimer missing");
});

await runAll();
