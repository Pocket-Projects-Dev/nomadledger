import Decimal from "decimal.js";
import { convertMinor } from "../money/money.ts";
import type { LocalExpense, LocalMember, LocalTrip } from "../local/types.ts";

/** Everything here is computed on the device from local data, so it works offline. */

const live = (expenses: LocalExpense[]) => expenses.filter((e) => !e.deleted);

export function byCategory(expenses: LocalExpense[]): Array<{ category: string; amount: bigint; count: number }> {
  const map = new Map<string, { amount: bigint; count: number }>();
  for (const e of live(expenses)) {
    const cur = map.get(e.category) ?? { amount: 0n, count: 0 };
    map.set(e.category, { amount: cur.amount + BigInt(e.baseAmount), count: cur.count + 1 });
  }
  return [...map.entries()]
    .map(([category, v]) => ({ category, ...v }))
    .sort((a, b) => (a.amount === b.amount ? a.category.localeCompare(b.category) : a.amount > b.amount ? -1 : 1));
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Spend per day from the first to the last day with spending, with quiet days as zero (at most 120 days). */
export function byDay(expenses: LocalExpense[]): Array<{ date: string; amount: bigint }> {
  const rows = live(expenses);
  if (rows.length === 0) return [];
  const totals = new Map<string, bigint>();
  for (const e of rows) totals.set(e.localDate, (totals.get(e.localDate) ?? 0n) + BigInt(e.baseAmount));
  const dates = [...totals.keys()].sort();
  const first = dates[0];
  const span = Math.min(daysBetween(first, dates[dates.length - 1]), 119);
  return Array.from({ length: span + 1 }, (_, i) => {
    const date = addDays(first, i);
    return { date, amount: totals.get(date) ?? 0n };
  });
}

/** What each person paid out, and what their own share of everything came to. */
export function perPerson(members: LocalMember[], expenses: LocalExpense[]): Array<{ memberId: string; paid: bigint; consumed: bigint }> {
  const paid = new Map<string, bigint>();
  const consumed = new Map<string, bigint>();
  for (const e of live(expenses)) {
    paid.set(e.payerMemberId, (paid.get(e.payerMemberId) ?? 0n) + BigInt(e.baseAmount));
    for (const [id, share] of Object.entries(e.shares)) consumed.set(id, (consumed.get(id) ?? 0n) + BigInt(share));
  }
  const ids = new Set([...members.filter((m) => !m.deleted).map((m) => m.id), ...paid.keys(), ...consumed.keys()]);
  return [...ids].map((memberId) => ({ memberId, paid: paid.get(memberId) ?? 0n, consumed: consumed.get(memberId) ?? 0n }));
}

export type BudgetState = {
  budget: bigint;
  spent: bigint;
  left: bigint; // negative when over
  pct: number; // 0..100+, of budget used
  daysLeft: number | null; // including today; null without an end date
  perDayLeft: bigint | null; // what you can spend per remaining day
  dailyAverage: bigint; // spent per day so far
  projected: bigint | null; // total at today's pace by the end date
  status: "ok" | "tight" | "over";
};

/** Budget progress and a daily allowance for the days left. */
export function budgetState(trip: LocalTrip, expenses: LocalExpense[], today: string): BudgetState | null {
  if (!trip.budget) return null;
  const budget = BigInt(trip.budget);
  if (budget <= 0n) return null;
  const rows = live(expenses);
  const spent = rows.reduce((s, e) => s + BigInt(e.baseAmount), 0n);
  const left = budget - spent;
  const pct = Number((spent * 10000n) / budget) / 100;

  const start = trip.startDate ?? rows.map((e) => e.localDate).sort()[0] ?? today;
  const elapsed = Math.max(1, Math.min(daysBetween(start, today) + 1, trip.endDate ? daysBetween(start, trip.endDate) + 1 : Infinity));
  const dailyAverage = spent / BigInt(elapsed);

  let daysLeft: number | null = null;
  let perDayLeft: bigint | null = null;
  let projected: bigint | null = null;
  if (trip.endDate) {
    const from = today < start ? start : today;
    daysLeft = Math.max(0, daysBetween(from, trip.endDate) + 1);
    perDayLeft = daysLeft > 0 && left > 0n ? left / BigInt(daysLeft) : daysLeft > 0 ? 0n : null;
    const totalDays = Math.max(1, daysBetween(start, trip.endDate) + 1);
    projected = today >= start ? dailyAverage * BigInt(totalDays) : null;
  }
  const status: BudgetState["status"] = left < 0n ? "over" : pct >= 85 || (projected !== null && projected > budget) ? "tight" : "ok";
  return { budget, spent, left, pct, daysLeft, perDayLeft, dailyAverage, projected, status };
}

export type FxCostItem = { id: string; cost: bigint; markupPct: number };

/**
 * The hidden cost of paying abroad: for every foreign expense where you entered what your card
 * actually charged, compare it with the official mid-market rate for that day.
 */
export function fxCost(expenses: LocalExpense[], baseCurrency: string): { total: bigint; items: FxCostItem[]; foreignCount: number } {
  const items: FxCostItem[] = [];
  let foreignCount = 0;
  for (const e of live(expenses)) {
    if (e.originalCurrency === baseCurrency) continue;
    foreignCount++;
    if (!e.fxRefRate) continue;
    try {
      const atReference = convertMinor(BigInt(e.originalAmount), e.originalCurrency, baseCurrency, e.fxRefRate);
      const cost = BigInt(e.baseAmount) - atReference;
      const markupPct = new Decimal(e.fxRate).div(e.fxRefRate).minus(1).mul(100).toDecimalPlaces(2).toNumber();
      items.push({ id: e.id, cost, markupPct });
    } catch {
      /* a malformed rate is skipped, never fatal */
    }
  }
  items.sort((a, b) => (a.cost === b.cost ? 0 : a.cost > b.cost ? -1 : 1));
  return { total: items.reduce((s, i) => s + i.cost, 0n), items, foreignCount };
}

export function biggest(expenses: LocalExpense[]): LocalExpense | null {
  return live(expenses).reduce<LocalExpense | null>((best, e) => (!best || BigInt(e.baseAmount) > BigInt(best.baseAmount) ? e : best), null);
}
