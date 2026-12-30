import type { StatementParseResult } from "./types.ts";

/**
 * Privacy-safe summary of a parse. Deliberately contains no file name, account
 * numbers, descriptions, dates or amounts — only counts and status flags.
 */
export interface PrivacyReport {
  pages: number;
  rows: number;
  creditRows: number;
  debitRows: number;
  unknownDirectionRows: number;
  warningTotal: number;
  warningCodes: string[];
  balance: string;
  headerFound: boolean;
  columnsInferred: boolean;
  editedRows: number;
  passwordUsed: boolean;
}

export interface ToolEvent {
  name: string;
  params: Record<string, string | number | boolean>;
}

export function buildPrivacyReport(
  result: StatementParseResult,
  opts: { editedRows?: number; passwordUsed?: boolean } = {},
): PrivacyReport {
  const rows = result.transactions;
  let creditRows = 0;
  let debitRows = 0;
  let unknownDirectionRows = 0;
  for (const r of rows) {
    if (r.direction === "credit" && r.amount !== null) creditRows++;
    else if (r.direction === "debit" && r.amount !== null) debitRows++;
    else unknownDirectionRows++;
  }
  const warningCodes = Object.keys(result.warnings).sort();
  const warningTotal = Object.values(result.warnings).reduce((n, v) => n + (v ?? 0), 0);
  return {
    pages: result.pageCount,
    rows: rows.length,
    creditRows,
    debitRows,
    unknownDirectionRows,
    warningTotal,
    warningCodes,
    balance: result.balance.status,
    headerFound: result.headerFound,
    columnsInferred: result.columnsInferred,
    editedRows: opts.editedRows ?? 0,
    passwordUsed: opts.passwordUsed ?? false,
  };
}

export function eventsForParseSuccess(report: PrivacyReport): ToolEvent[] {
  return [
    {
      name: "bank_statement_parse_success",
      params: {
        pages: report.pages,
        rows: report.rows,
        warnings: report.warningTotal,
        balance: report.balance,
        password: report.passwordUsed,
        inferred_columns: report.columnsInferred,
      },
    },
  ];
}

export function eventsForParseError(code: string): ToolEvent[] {
  return [{ name: "bank_statement_parse_error", params: { error: code } }];
}

export function eventsForExport(kind: "csv" | "xlsx", report: PrivacyReport): ToolEvent[] {
  return [
    {
      name: "bank_statement_export",
      params: {
        format: kind,
        rows: report.rows,
        pages: report.pages,
        balance: report.balance,
        warnings: report.warningTotal,
        edited_rows: report.editedRows,
      },
    },
  ];
}

/** Simple per-session gate so one-shot analytics events fire at most once. */
export function createEventGate(): { once(key: string): boolean } {
  const seen = new Set<string>();
  return {
    once(key: string): boolean {
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    },
  };
}
