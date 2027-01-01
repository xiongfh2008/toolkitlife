/**
 * Shared types for the Bank Statement Converter.
 *
 * Coordinates are PDF points with the origin at the TOP-LEFT of the page
 * (x grows right, y grows down), matching how the layout reconstruction and
 * the highlight overlay consume them. The PDF extractor converts pdf.js
 * bottom-left coordinates before handing pages to the parser.
 */

/** A single positioned text run extracted from a PDF page. */
export interface RawTextItem {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One PDF page with positioned text items (y measured from the top). */
export interface StatementPage {
  pageNumber: number;
  width: number;
  height: number;
  items: RawTextItem[];
}

export type WarningCode =
  | "ambiguous_date"
  | "year_inferred"
  | "date_parse_failed"
  | "amount_ambiguous"
  | "direction_ambiguous"
  | "missing_amount"
  | "columns_inferred"
  | "balance_chain_mismatch";

export const WARNING_CODES: WarningCode[] = [
  "ambiguous_date",
  "year_inferred",
  "date_parse_failed",
  "amount_ambiguous",
  "direction_ambiguous",
  "missing_amount",
  "columns_inferred",
  "balance_chain_mismatch",
];

/** Bounding box of a source line, used to highlight it on the PDF preview. */
export interface SourceBox {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Direction = "credit" | "debit";

/** One reconstructed transaction row (editable in the UI). */
export interface Transaction {
  id: string;
  /** Primary page the row was found on. */
  page: number;
  /** Internal ids of the source lines that were merged into this row. */
  lineIds: string[];
  /** ISO date (yyyy-mm-dd) or null when it could not be resolved. */
  date: string | null;
  /** Alternative date when the day/month order was ambiguous. */
  dateAlt: string | null;
  /** The date exactly as printed. */
  rawDate: string;
  description: string;
  debit: number | null;
  credit: number | null;
  /** Absolute amount (positive magnitude). */
  amount: number | null;
  /** Signed amount: credits positive, debits negative. */
  signedAmount: number | null;
  direction: Direction | null;
  balance: number | null;
  warnings: WarningCode[];
  /** Boxes of the source lines for the PDF preview highlight. */
  sources: SourceBox[];
  /** True once the user edited this row. */
  edited?: boolean;
}

export type BalanceStatus = "ok" | "mismatch" | "incomplete" | "unavailable";

export interface BalanceCheck {
  status: BalanceStatus;
  opening: number | null;
  closing: number | null;
  /** Total of all known credits (positive). */
  credits: number;
  /** Total of all known debits (positive). */
  debits: number;
  expectedClosing: number | null;
  /** expectedClosing - closing, rounded to cents. */
  difference: number | null;
  /** Rows whose direction or amount is unknown. */
  uncheckedRows: number;
  openingDerived: boolean;
  closingFromRow: boolean;
  chainMismatches: number;
}

export interface StatementParseResult {
  pageCount: number;
  transactions: Transaction[];
  balance: BalanceCheck;
  headerFound: boolean;
  columnsInferred: boolean;
  openingBalance: number | null;
  closingBalance: number | null;
  periodText: string | null;
  ignoredLineCount: number;
  headerFooterLineCount: number;
  textCharCount: number;
  warnings: Partial<Record<WarningCode, number>>;
}

export type ParseErrorCode = "empty" | "no_text" | "no_transactions";

export type ParseOutcome =
  | { ok: true; result: StatementParseResult }
  | { ok: false; code: ParseErrorCode };

export interface RowEditPatch {
  date?: string | null;
  description?: string;
  /** Signed amount: credits positive, debits negative; null clears the amount. */
  signedAmount?: number | null;
  deleted?: boolean;
}
