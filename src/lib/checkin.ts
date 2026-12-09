/**
 * Daily spend check-in (F7): "Today: ₹14,200 · 40% food · biggest: Dinner ₹4,800".
 * Shown after 6 pm for today, and before noon for yesterday. Pure: no dates from the clock here,
 * the caller passes the phone's local date and hour. All amounts are in the trip's base currency
 * (each expense's baseAmount), so foreign spends are counted at the rate they were saved with.
 */
export type DayExpense = { localDate: string; baseAmount: string; category: string; title: string; deleted?: boolean };

export type DaySummary = {
  date: string;
  total: bigint;
  count: number;
  byCategory: Record<string, bigint>;
  biggest: { title: string; amount: bigint } | null;
};

export type Checkin = {
  which: "today" | "yesterday";
  date: string;
  total: bigint;
  count: number;
  top: { category: string; pct: number } | null;
  biggest: { title: string; amount: bigint } | null;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** One summary per day that has spending. */
export function daySummaries(expenses: DayExpense[]): Map<string, DaySummary> {
  const out = new Map<string, DaySummary>();
  for (const e of expenses) {
    if (e.deleted || !DATE.test(e.localDate)) continue;
    let amount: bigint;
    try { amount = BigInt(e.baseAmount); } catch { continue; }
    if (amount <= 0n) continue;
    const d = out.get(e.localDate) ?? { date: e.localDate, total: 0n, count: 0, byCategory: {}, biggest: null };
    d.total += amount;
    d.count += 1;
    d.byCategory[e.category] = (d.byCategory[e.category] ?? 0n) + amount;
    if (!d.biggest || amount > d.biggest.amount) d.biggest = { title: e.title, amount };
    out.set(e.localDate, d);
  }
  return out;
}

/** Whole-number share, rounded half up, of part in total. */
export function percent(part: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  return Number((part * 200n + total) / (total * 2n));
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Which day to show right now, or null between noon and 6 pm (and when that day has no spending). */
export function pickCheckin(days: Map<string, DaySummary>, today: string, hour: number): Checkin | null {
  if (!DATE.test(today)) return null;
  const which = hour >= 18 ? "today" : hour < 12 ? "yesterday" : null;
  if (!which) return null;
  const date = which === "today" ? today : addDays(today, -1);
  const d = days.get(date);
  if (!d || d.total <= 0n) return null;
  // Top category: biggest amount; ties go to the alphabetically first id so the card doesn't flicker.
  const top = Object.entries(d.byCategory).sort(([a, x], [b, y]) => (x === y ? (a < b ? -1 : 1) : x > y ? -1 : 1))[0];
  return {
    which, date, total: d.total, count: d.count,
    top: top ? { category: top[0], pct: percent(top[1], d.total) } : null,
    biggest: d.biggest,
  };
}

/** The phone's local date (YYYY-MM-DD) and hour. */
export function localNow(now = new Date()): { date: string; hour: number } {
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return { date, hour: now.getHours() };
}

/** Plain-JSON form for sending summaries to a friend's page (bigints as strings). */
export type DaySummaryJson = { date: string; total: string; count: number; byCategory: Record<string, string>; biggest: { title: string; amount: string } | null };
export const daysToJson = (m: Map<string, DaySummary>): DaySummaryJson[] =>
  [...m.values()].map((d) => ({
    date: d.date, total: d.total.toString(), count: d.count,
    byCategory: Object.fromEntries(Object.entries(d.byCategory).map(([k, v]) => [k, v.toString()])),
    biggest: d.biggest ? { title: d.biggest.title, amount: d.biggest.amount.toString() } : null,
  }));
export const daysFromJson = (list: DaySummaryJson[]): Map<string, DaySummary> =>
  new Map(list.map((d) => [d.date, {
    date: d.date, total: BigInt(d.total), count: d.count,
    byCategory: Object.fromEntries(Object.entries(d.byCategory).map(([k, v]) => [k, BigInt(v)])),
    biggest: d.biggest ? { title: d.biggest.title, amount: BigInt(d.biggest.amount) } : null,
  }]));
