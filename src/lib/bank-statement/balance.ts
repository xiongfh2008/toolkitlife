import type { BalanceCheck, Direction, Transaction, WarningCode } from "./types.ts";

const EPS = 0.005;

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function addWarning(tx: Transaction, code: WarningCode): void {
  if (!tx.warnings.includes(code)) tx.warnings.push(code);
}

export function clearWarning(tx: Transaction, code: WarningCode): void {
  tx.warnings = tx.warnings.filter((w) => w !== code);
}

export function setDirection(tx: Transaction, direction: Direction): void {
  tx.direction = direction;
  tx.signedAmount = tx.amount === null ? null : direction === "credit" ? tx.amount : -tx.amount;
  tx.debit = direction === "debit" ? tx.amount : null;
  tx.credit = direction === "credit" ? tx.amount : null;
}

export interface DirectionInference {
  rows: Transaction[];
  chainMismatches: number;
  derivedOpening: number | null;
}

/**
 * Resolve unknown directions and verify the running balance chain.
 * - Rows flagged `direction_ambiguous` are resolved when the balance delta matches.
 * - Rows whose direction contradicts the balance delta get `balance_chain_mismatch`.
 * - When the opening balance is missing it is derived from the first balanced row
 *   (only if every preceding row has a known signed amount).
 */
export function inferDirections(rows: Transaction[], opening: number | null): DirectionInference {
  const out = rows.map((r) => ({ ...r, warnings: [...r.warnings] }));
  let chainMismatches = 0;
  let derivedOpening: number | null = null;

  if (opening === null) {
    let running = 0;
    let derivable = true;
    for (const r of out) {
      if (r.signedAmount !== null) running += r.signedAmount;
      else derivable = false;
      if (r.balance !== null) {
        if (derivable) derivedOpening = round2(r.balance - running);
        break;
      }
      if (!derivable) break;
    }
  }

  let prevBalance: number | null = opening ?? derivedOpening;
  for (const r of out) {
    const ambiguous = r.warnings.includes("direction_ambiguous");
    if (r.balance !== null) {
      if (prevBalance !== null) {
        const delta = round2(r.balance - prevBalance);
        if (r.amount !== null && r.amount > 0) {
          const matchesCredit = Math.abs(delta - r.amount) <= EPS;
          const matchesDebit = Math.abs(delta + r.amount) <= EPS;
          if (r.direction === null || ambiguous) {
            if (matchesCredit && !matchesDebit) {
              setDirection(r, "credit");
              clearWarning(r, "direction_ambiguous");
            } else if (matchesDebit && !matchesCredit) {
              setDirection(r, "debit");
              clearWarning(r, "direction_ambiguous");
            } else if (!matchesCredit && !matchesDebit) {
              addWarning(r, "balance_chain_mismatch");
              chainMismatches++;
            }
          } else if (r.signedAmount !== null) {
            if (Math.abs(delta - r.signedAmount) > EPS) {
              if (ambiguous && Math.abs(delta + r.signedAmount) <= EPS) {
                setDirection(r, r.direction === "credit" ? "debit" : "credit");
                clearWarning(r, "direction_ambiguous");
              } else {
                addWarning(r, "balance_chain_mismatch");
                chainMismatches++;
              }
            }
          }
        }
      }
      prevBalance = r.balance;
    } else if (r.signedAmount !== null) {
      if (prevBalance !== null) prevBalance = round2(prevBalance + r.signedAmount);
    } else {
      prevBalance = null;
    }
  }

  return { rows: out, chainMismatches, derivedOpening };
}

export interface BalanceCheckOptions {
  opening: number | null;
  closing: number | null;
  openingDerived?: boolean;
  closingFromRow?: boolean;
  chainMismatches?: number;
}

export function computeBalanceCheck(rows: Transaction[], opts: BalanceCheckOptions): BalanceCheck {
  let credits = 0;
  let debits = 0;
  let uncheckedRows = 0;
  for (const r of rows) {
    if (r.direction === "credit" && r.amount !== null) credits = round2(credits + r.amount);
    else if (r.direction === "debit" && r.amount !== null) debits = round2(debits + r.amount);
    else uncheckedRows++;
  }
  const { opening, closing } = opts;
  const expectedClosing = opening !== null ? round2(opening + credits - debits) : null;
  const difference =
    expectedClosing !== null && closing !== null ? round2(expectedClosing - closing) : null;

  let status: BalanceCheck["status"];
  if (opening === null || closing === null) status = "unavailable";
  else if (uncheckedRows > 0) status = "incomplete";
  else status = Math.abs(difference ?? 0) <= EPS ? "ok" : "mismatch";

  return {
    status,
    opening,
    closing,
    credits,
    debits,
    expectedClosing,
    difference,
    uncheckedRows,
    openingDerived: opts.openingDerived ?? false,
    closingFromRow: opts.closingFromRow ?? false,
    chainMismatches: opts.chainMismatches ?? 0,
  };
}
