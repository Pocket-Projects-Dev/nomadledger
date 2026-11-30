import { convertMinor } from "../money/money.ts";
import { computeShares, sharesToStrings, type SplitSpec } from "../ledger/split.ts";
import { expenseEntries, settlementEntries, type Entry } from "../ledger/balances.ts";

/**
 * The single place where an expense becomes numbers. Used on the device for
 * instant display and on the server as the authority, so both always agree.
 */
export function computeExpense(input: {
  originalAmount: string;
  originalCurrency: string;
  baseCurrency: string;
  fxRate: string;
  payerMemberId: string;
  split: SplitSpec;
}): { baseAmount: string; shares: Record<string, string>; entries: Entry[] } {
  const original = BigInt(input.originalAmount);
  const base =
    input.originalCurrency === input.baseCurrency
      ? original
      : convertMinor(original, input.originalCurrency, input.baseCurrency, input.fxRate);
  const shares = computeShares(base, input.split, original);
  const entries = expenseEntries({ payerId: input.payerMemberId, baseAmount: base, shares });
  return { baseAmount: base.toString(), shares: sharesToStrings(shares), entries };
}

export function computeSettlement(input: { fromMemberId: string; toMemberId: string; amount: string }): Entry[] {
  return settlementEntries({ fromId: input.fromMemberId, toId: input.toMemberId, amount: BigInt(input.amount) });
}
