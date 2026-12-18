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

export type Payment = { from: string; to: string; amount: bigint; at?: string | null; id?: string | null };

const BIG = Number.MAX_SAFE_INTEGER;

/**
 * "Fewest payments" that stay put (v19).
 *
 * Re-running the greedy match on balances after every payment reshuffles everyone else: when one
 * person pays, others can be told to pay someone new, or a different amount. So the plan is made
 * from balances WITHOUT recorded payments (expenses and card top-ups only), and each payment, in
 * the order it was recorded, only shrinks its own line. Paying a line, in full or in part, never
 * changes any other line. New or edited expenses still re-plan, because they change what's owed.
 *
 * Money paid beyond a line (or to someone the plan didn't send you to) is forwarded: the person
 * who received too much pays it to whoever the payer still owes, as far as that goes, and any
 * rest goes back to the payer. Only the payer's and receiver's lines change.
 *
 * The lines always settle `actual` exactly; if they somehow don't, this falls back to
 * simplifyDebts(actual).
 */
export function settlePlan(basis: Record<string, bigint>, payments: Payment[], actual: Record<string, bigint>): Transfer[] {
  const r = settleLines(basis, payments, actual);
  return r.ok ? r.lines : simplifyDebts(actual);
}

/** settlePlan without the safety net; `ok` says whether the lines settle `actual` exactly (tests check it always does). */
export function settleLines(basis: Record<string, bigint>, payments: Payment[], actual: Record<string, bigint>): { lines: Transfer[]; ok: boolean } {
  const plan = simplifyDebts(basis);
  // "a|b" with a < b → what a owes b (negative: b owes a).
  const pair = new Map<string, bigint>();
  const keyOf = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);
  const owes = (x: string, y: string) => {
    const v = pair.get(keyOf(x, y)) ?? 0n;
    return x < y ? v : -v;
  };
  const add = (x: string, y: string, amount: bigint) => { // x owes y `amount` more
    if (x === y || amount === 0n) return;
    const k = keyOf(x, y);
    const v = (pair.get(k) ?? 0n) + (x < y ? amount : -amount);
    if (v === 0n) pair.delete(k);
    else pair.set(k, v);
  };
  const rank = new Map<string, number>();
  plan.forEach((t, i) => { add(t.from, t.to, t.amount); rank.set(`${t.from}>${t.to}`, i); });

  const time = (p: Payment) => { const t = p.at ? Date.parse(p.at) : NaN; return Number.isNaN(t) ? BIG : t; };
  const ordered = payments
    .map((p, i) => ({ p, i, t: time(p) }))
    .filter(({ p }) => p.from !== p.to && p.amount > 0n)
    .sort((a, b) => a.t - b.t || byId(a.p.id ?? "", b.p.id ?? "") || a.i - b.i);

  for (const { p } of ordered) {
    const before = owes(p.to, p.from);
    add(p.from, p.to, -p.amount);
    const after = before + p.amount;
    let extra = (after > 0n ? after : 0n) - (before > 0n ? before : 0n);
    if (extra <= 0n) continue;
    // p.to now holds money p.from meant for others: p.to pays the people p.from still owes.
    const others: Array<{ id: string; v: bigint }> = [];
    for (const k of pair.keys()) {
      const [a, b] = k.split("|");
      const z = a === p.from ? b : b === p.from ? a : null;
      if (!z || z === p.to) continue;
      const v = owes(p.from, z);
      if (v > 0n) others.push({ id: z, v });
    }
    others.sort((x, y) => (x.v === y.v ? byId(x.id, y.id) : x.v > y.v ? -1 : 1));
    for (const o of others) {
      const m = extra < o.v ? extra : o.v;
      add(p.to, p.from, -m);
      add(p.from, o.id, -m);
      add(p.to, o.id, m);
      extra -= m;
      if (extra === 0n) break;
    }
  }

  const out: Transfer[] = [];
  for (const [k, v] of pair) {
    const [a, b] = k.split("|");
    out.push(v > 0n ? { from: a, to: b, amount: v } : { from: b, to: a, amount: -v });
  }
  // Lines keep their plan order, so the list doesn't jump around; anything new goes last.
  out.sort((x, y) => (rank.get(`${x.from}>${x.to}`) ?? BIG) - (rank.get(`${y.from}>${y.to}`) ?? BIG)
    || (x.amount === y.amount ? byId(`${x.from}>${x.to}`, `${y.from}>${y.to}`) : x.amount > y.amount ? -1 : 1));

  const net = new Map<string, bigint>();
  for (const t of out) {
    net.set(t.from, (net.get(t.from) ?? 0n) - t.amount);
    net.set(t.to, (net.get(t.to) ?? 0n) + t.amount);
  }
  for (const id of new Set([...Object.keys(actual), ...net.keys()])) {
    if ((net.get(id) ?? 0n) !== (actual[id] ?? 0n)) return { lines: out, ok: false };
  }
  return { lines: out, ok: true };
}
