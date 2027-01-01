import { addWarning, clearWarning, computeBalanceCheck, round2, setDirection } from "./balance.ts";
import { parseDateText } from "./parse.ts";
import type { BalanceCheck, RowEditPatch, Transaction } from "./types.ts";

/**
 * Apply an edit to one row. Editing a signed amount also clears the amount /
 * direction warnings, and editing a date re-runs the date parser so warnings
 * always describe the current row state.
 */
export function applyRowEdit(rows: Transaction[], id: string, patch: RowEditPatch): Transaction[] {
  return rows.map((row) => {
    if (row.id !== id) return row;
    const next: Transaction = { ...row, warnings: [...row.warnings], edited: true };

    if (patch.description !== undefined) {
      next.description = patch.description.replace(/\s+/g, " ").trim();
    }

    if (patch.signedAmount !== undefined) {
      const v = patch.signedAmount;
      if (v === null || !Number.isFinite(v)) {
        next.amount = null;
        next.signedAmount = null;
        next.direction = null;
        next.debit = null;
        next.credit = null;
        addWarning(next, "missing_amount");
      } else {
        const abs = Math.abs(round2(v));
        next.amount = abs;
        next.debit = null;
        next.credit = null;
        clearWarning(next, "amount_ambiguous");
        if (abs === 0) {
          next.direction = null;
          next.signedAmount = null;
          addWarning(next, "missing_amount");
          addWarning(next, "direction_ambiguous");
        } else {
          setDirection(next, v < 0 ? "debit" : "credit");
          clearWarning(next, "missing_amount");
          clearWarning(next, "direction_ambiguous");
        }
      }
    }

    if (patch.date !== undefined) {
      const raw = (patch.date ?? "").trim();
      if (!raw) {
        next.date = null;
        next.dateAlt = null;
        next.rawDate = "";
        addWarning(next, "date_parse_failed");
      } else {
        const year = row.date ? Number(row.date.slice(0, 4)) : null;
        const parsed = parseDateText(raw, { order: null, year: Number.isFinite(year) ? year : null });
        if (parsed.iso) {
          next.date = parsed.iso;
          next.rawDate = raw;
          next.dateAlt = null;
          clearWarning(next, "date_parse_failed");
          if (!parsed.warnings.includes("ambiguous_date")) clearWarning(next, "ambiguous_date");
          if (!parsed.warnings.includes("year_inferred")) clearWarning(next, "year_inferred");
        } else {
          next.date = null;
          next.dateAlt = null;
          next.rawDate = raw;
          addWarning(next, "date_parse_failed");
        }
      }
    }

    return next;
  });
}

export function deleteRow(rows: Transaction[], id: string): Transaction[] {
  return rows.filter((r) => r.id !== id);
}

/** Recompute the balance check after edits (chain mismatch flags go stale once rows change). */
export function recheckBalance(rows: Transaction[], base: BalanceCheck): BalanceCheck {
  const edited = rows.some((r) => r.edited);
  return computeBalanceCheck(rows, {
    opening: base.opening,
    closing: base.closing,
    openingDerived: base.openingDerived,
    closingFromRow: base.closingFromRow,
    chainMismatches: edited ? 0 : base.chainMismatches,
  });
}

/** Parse the signed amount text typed into the editor; returns null for invalid input. */
export function parseSignedAmountInput(input: string): number | null {
  const t = input.trim().replace(/,/g, "");
  if (!t) return null;
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
