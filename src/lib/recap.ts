import { whoTicks } from "./plan/format.ts";
import { percent } from "./checkin.ts";

/**
 * Trip recap (F5): the numbers for the "Trip recap" sheet and the friends' "Trip so far" card.
 * Totals only, nobody's debts: safe to share as a picture. Pure; amounts in the base currency.
 */
type Exp = { localDate: string; baseAmount: string; category: string; title: string; payerMemberId: string; deleted?: boolean };
type Member = { id: string; displayName: string; deleted?: boolean };
type Item = { id: string; kind: string; scope: "each" | "shared" | "some" | null; assigneeIds: string[]; deleted?: boolean };
type Check = { itemId: string; memberId: string; checked: boolean };

export type Recap = {
  total: bigint;
  people: number;
  perPerson: bigint;
  days: number;
  perDay: bigint;
  count: number;
  biggest: { title: string; amount: bigint; date: string } | null;
  topCategory: { category: string; amount: bigint; pct: number } | null;
  topPayer: { memberId: string; name: string; amount: bigint } | null;
  places: { done: number; total: number };
  packing: { done: number; total: number };
};

const DAY = 86_400_000;
const utc = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Days: the trip's own dates when set (so far, if it's still going), otherwise first to last day
 * with spending. Always at least 1 when there's any spending.
 */
export function tripDays(trip: { startDate?: string | null; endDate?: string | null }, dates: string[], today?: string): number {
  const valid = dates.filter((d) => DATE.test(d)).sort();
  let from = trip.startDate && DATE.test(trip.startDate) ? trip.startDate : valid[0];
  let to = trip.endDate && DATE.test(trip.endDate) ? trip.endDate : valid[valid.length - 1];
  if (!from || !to) return 0;
  if (today && DATE.test(today) && today < to && today >= from) to = today;
  if (valid.length && valid[valid.length - 1] > to) to = valid[valid.length - 1];
  if (valid.length && valid[0] < from) from = valid[0];
  return Math.max(1, Math.round((utc(to) - utc(from)) / DAY) + 1);
}

export function recap(
  trip: { startDate?: string | null; endDate?: string | null },
  members: Member[],
  expenses: Exp[],
  items: Item[] = [],
  checks: Check[] = [],
  today?: string,
): Recap {
  const live = expenses.filter((e) => !e.deleted);
  const people = members.filter((m) => !m.deleted);
  const amt = (e: Exp) => { try { return BigInt(e.baseAmount); } catch { return 0n; } };
  const total = live.reduce((s, e) => s + amt(e), 0n);
  const days = live.length ? tripDays(trip, live.map((e) => e.localDate), today) : 0;

  let biggest: Recap["biggest"] = null;
  const byCat = new Map<string, bigint>();
  const byPayer = new Map<string, bigint>();
  for (const e of live) {
    const a = amt(e);
    if (!biggest || a > biggest.amount) biggest = { title: e.title, amount: a, date: e.localDate };
    byCat.set(e.category, (byCat.get(e.category) ?? 0n) + a);
    byPayer.set(e.payerMemberId, (byPayer.get(e.payerMemberId) ?? 0n) + a);
  }
  const first = <K>(m: Map<K, bigint>) => [...m.entries()].sort(([ka, a], [kb, b]) => (a === b ? (String(ka) < String(kb) ? -1 : 1) : a > b ? -1 : 1))[0];
  const cat = first(byCat);
  const payer = first(byPayer);

  const liveItems = items.filter((i) => !i.deleted);
  const ticked = (itemId: string, memberId?: string) => checks.some((c) => c.itemId === itemId && c.checked && (!memberId || c.memberId === memberId));
  const places = liveItems.filter((i) => i.kind === "place");
  const ids = people.map((m) => m.id);
  let packDone = 0, packTotal = 0;
  for (const p of liveItems.filter((i) => i.kind === "pack")) {
    // Shared: one person brings it for everyone, so it's one to-do, done when anyone has it.
    if (p.scope === "shared") { packTotal += 1; if (ticked(p.id)) packDone += 1; continue; }
    const who = whoTicks(p as Parameters<typeof whoTicks>[0], ids);
    if (who === null) continue; // "if you need it": not a to-do for anyone
    packTotal += who.length;
    packDone += who.filter((id) => ticked(p.id, id)).length;
  }

  return {
    total,
    people: people.length,
    perPerson: people.length ? total / BigInt(people.length) : 0n,
    days,
    perDay: days ? total / BigInt(days) : 0n,
    count: live.length,
    biggest,
    topCategory: cat ? { category: cat[0], amount: cat[1], pct: percent(cat[1], total) } : null,
    topPayer: payer ? { memberId: payer[0], name: members.find((m) => m.id === payer[0])?.displayName ?? "Someone", amount: payer[1] } : null,
    places: { done: places.filter((p) => ticked(p.id)).length, total: places.length },
    packing: { done: packDone, total: packTotal },
  };
}

/** Plain JSON for a friend's page. */
export type RecapJson = Omit<Recap, "total" | "perPerson" | "perDay" | "biggest" | "topCategory" | "topPayer"> & {
  total: string; perPerson: string; perDay: string;
  biggest: { title: string; amount: string; date: string } | null;
  topCategory: { category: string; amount: string; pct: number } | null;
  topPayer: { memberId: string; name: string; amount: string } | null;
};
export const recapToJson = (r: Recap): RecapJson => ({
  ...r, total: r.total.toString(), perPerson: r.perPerson.toString(), perDay: r.perDay.toString(),
  biggest: r.biggest ? { ...r.biggest, amount: r.biggest.amount.toString() } : null,
  topCategory: r.topCategory ? { ...r.topCategory, amount: r.topCategory.amount.toString() } : null,
  topPayer: r.topPayer ? { ...r.topPayer, amount: r.topPayer.amount.toString() } : null,
});
export const recapFromJson = (r: RecapJson): Recap => ({
  ...r, total: BigInt(r.total), perPerson: BigInt(r.perPerson), perDay: BigInt(r.perDay),
  biggest: r.biggest ? { ...r.biggest, amount: BigInt(r.biggest.amount) } : null,
  topCategory: r.topCategory ? { ...r.topCategory, amount: BigInt(r.topCategory.amount) } : null,
  topPayer: r.topPayer ? { ...r.topPayer, amount: BigInt(r.topPayer.amount) } : null,
});
