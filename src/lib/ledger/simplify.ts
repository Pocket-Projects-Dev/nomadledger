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

/**
 * Who pays whom (v20): fewest payments where nobody who's owed money is asked to pay, and a
 * recorded payment never moves anyone else.
 *
 * Planned on what each person still owes or is owed right now (`actual`, after payments), so every
 * line runs from someone who owes to someone who's owed. Three steps, each filling in a fixed
 * order that recorded payments can't change:
 *   1. Partners first: if your partner on the trip is owed money, you pay them, up to what they're owed.
 *   2. Then your "home": the person the expenses-only plan (`basis`) sends you to, in member order,
 *      up to what they're still owed.
 *   3. Whatever is left is matched up in member order.
 * Each step is a waterfall over a fixed order, so paying a line, in full or in part, only shrinks
 * that line. New or edited expenses still re-plan, because they change what's owed.
 */
export function steadyPlan(actual: Record<string, bigint>, basis: Record<string, bigint> = actual, partners: Record<string, string> = {}): Transfer[] {
  const ids = Object.keys(actual).filter((id) => actual[id] !== 0n).sort(byId);
  const owes = new Map(ids.filter((id) => actual[id] < 0n).map((id) => [id, -actual[id]]));
  const owed = new Map(ids.filter((id) => actual[id] > 0n).map((id) => [id, actual[id]]));
  const lines = new Map<string, bigint>();
  const pay = (from: string, to: string, cap: bigint) => {
    const m = [owes.get(from) ?? 0n, owed.get(to) ?? 0n, cap].reduce((a, b) => (b < a ? b : a));
    if (m <= 0n) return;
    lines.set(`${from}>${to}`, (lines.get(`${from}>${to}`) ?? 0n) + m);
    owes.set(from, owes.get(from)! - m);
    owed.set(to, owed.get(to)! - m);
  };
  const BIGCAP = 1n << 62n;
  const debtors = [...owes.keys()];
  const creditors = [...owed.keys()];

  // 1. Partners first.
  for (const d of debtors) { const p = partners[d]; if (p && owed.has(p)) pay(d, p, BIGCAP); }

  // 2. Home: your biggest line in the expenses-only plan (ties: member order). Each person who's
  //    owed money takes their home payers in member order, up to what they're still owed.
  const home = new Map<string, Transfer>();
  for (const t of simplifyDebts(basis)) {
    const b = home.get(t.from);
    if (!b || t.amount > b.amount || (t.amount === b.amount && byId(t.to, b.to) < 0)) home.set(t.from, t);
  }
  for (const c of creditors) for (const d of debtors) if (home.get(d)?.to === c) pay(d, c, BIGCAP);

  // 3. The rest, in member order.
  let ci = 0;
  for (const d of debtors) {
    while ((owes.get(d) ?? 0n) > 0n && ci < creditors.length) {
      const c = creditors[ci];
      if ((owed.get(c) ?? 0n) === 0n) { ci++; continue; }
      pay(d, c, BIGCAP);
    }
  }

  // Fixed display order: by who receives (member order), then who pays.
  const rank = new Map(ids.map((id, i) => [id, i]));
  const out: Transfer[] = [...lines.entries()].map(([k, amount]) => { const [from, to] = k.split(">"); return { from, to, amount }; })
    .sort((a, b) => (rank.get(a.to)! - rank.get(b.to)!) || (rank.get(a.from)! - rank.get(b.from)!));

  const net = new Map<string, bigint>();
  for (const t of out) { net.set(t.from, (net.get(t.from) ?? 0n) - t.amount); net.set(t.to, (net.get(t.to) ?? 0n) + t.amount); }
  for (const id of new Set([...Object.keys(actual), ...net.keys()])) if ((net.get(id) ?? 0n) !== (actual[id] ?? 0n)) return simplifyDebts(actual);
  return out;
}
