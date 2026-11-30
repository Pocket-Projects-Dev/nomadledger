export type Transfer = { from: string; to: string; amount: bigint };

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Greedy minimum-cash-flow: repeatedly match the largest debtor with the
 * largest creditor. Sorting is fully specified (amount desc, then id asc),
 * so identical balances always give identical transfers. Greedy is not
 * guaranteed to find the theoretical minimum number of transfers (that
 * problem is NP-hard); it is chosen for determinism and explainability.
 */
export function simplifyDebts(balances: Record<string, bigint>): Transfer[] {
  const creditors = Object.entries(balances).filter(([, v]) => v > 0n).map(([id, v]) => ({ id, v }));
  const debtors = Object.entries(balances).filter(([, v]) => v < 0n).map(([id, v]) => ({ id, v: -v }));
  const total = creditors.reduce((s, c) => s + c.v, 0n) - debtors.reduce((s, d) => s + d.v, 0n);
  if (total !== 0n) throw new Error("Balances must sum to zero");

  const sort = (arr: Array<{ id: string; v: bigint }>) =>
    arr.sort((a, b) => (a.v === b.v ? byId(a.id, b.id) : a.v > b.v ? -1 : 1));

  const out: Transfer[] = [];
  sort(creditors);
  sort(debtors);
  while (creditors.length && debtors.length) {
    const c = creditors[0];
    const d = debtors[0];
    const amount = c.v < d.v ? c.v : d.v;
    out.push({ from: d.id, to: c.id, amount });
    c.v -= amount;
    d.v -= amount;
    if (c.v === 0n) creditors.shift();
    if (d.v === 0n) debtors.shift();
    sort(creditors);
    sort(debtors);
  }
  return out;
}
