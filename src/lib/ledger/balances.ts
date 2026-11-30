import type { Shares } from "./split.ts";

export type LedgerExpense = { payerId: string; baseAmount: bigint; shares: Shares; deleted?: boolean };
export type LedgerSettlement = { fromId: string; toId: string; amount: bigint; deleted?: boolean };
export type Entry = { memberId: string; amount: bigint };

/**
 * Sign convention: positive = this member is owed money, negative = owes.
 * Expense: payer +amount, each participant -share. Settlement: payer +amount, recipient -amount.
 */
export function expenseEntries(e: LedgerExpense): Entry[] {
  const entries: Entry[] = [{ memberId: e.payerId, amount: e.baseAmount }];
  for (const id of Object.keys(e.shares).sort()) {
    entries.push({ memberId: id, amount: -e.shares[id] });
  }
  assertZeroSum(entries);
  return entries;
}

export function settlementEntries(s: LedgerSettlement): Entry[] {
  const entries = [
    { memberId: s.fromId, amount: s.amount },
    { memberId: s.toId, amount: -s.amount },
  ];
  assertZeroSum(entries);
  return entries;
}

export function assertZeroSum(entries: Entry[]): void {
  const sum = entries.reduce((s, e) => s + e.amount, 0n);
  if (sum !== 0n) throw new Error(`Ledger invariant violated: entries sum to ${sum}`);
}

export function computeBalances(
  memberIds: string[],
  expenses: LedgerExpense[],
  settlements: LedgerSettlement[],
): Record<string, bigint> {
  const bal: Record<string, bigint> = {};
  for (const id of memberIds) bal[id] = 0n;
  const add = (entries: Entry[]) => {
    for (const en of entries) bal[en.memberId] = (bal[en.memberId] ?? 0n) + en.amount;
  };
  for (const e of expenses) if (!e.deleted) add(expenseEntries(e));
  for (const s of settlements) if (!s.deleted) add(settlementEntries(s));
  const total = Object.values(bal).reduce((s, v) => s + v, 0n);
  if (total !== 0n) throw new Error(`Trip balances sum to ${total}, expected 0`);
  return bal;
}

/** Pairwise "who owes whom" without simplification, netted per pair. */
export function directDebts(expenses: LedgerExpense[], settlements: LedgerSettlement[]) {
  const pair = new Map<string, bigint>(); // key "a|b" with a<b; positive = b owes a
  const bump = (creditor: string, debtor: string, amount: bigint) => {
    if (creditor === debtor || amount === 0n) return;
    const [a, b] = creditor < debtor ? [creditor, debtor] : [debtor, creditor];
    const key = `${a}|${b}`;
    const signed = creditor === a ? amount : -amount;
    pair.set(key, (pair.get(key) ?? 0n) + signed);
  };
  for (const e of expenses) {
    if (e.deleted) continue;
    for (const [id, share] of Object.entries(e.shares)) bump(e.payerId, id, share);
  }
  for (const s of settlements) {
    if (s.deleted) continue;
    bump(s.toId, s.fromId, -s.amount); // paying reduces what `from` owes `to`
  }
  const out: Array<{ from: string; to: string; amount: bigint }> = [];
  for (const key of [...pair.keys()].sort()) {
    const v = pair.get(key)!;
    if (v === 0n) continue;
    const [a, b] = key.split("|");
    if (v > 0n) out.push({ from: b, to: a, amount: v });
    else out.push({ from: a, to: b, amount: -v });
  }
  return out;
}
