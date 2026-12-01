"use client";
import { useMemo } from "react";
import { Download, Share2 } from "lucide-react";
import { biggest, budgetState, byCategory, byDay, daysBetween, fxCost, perPerson } from "@/lib/ledger/insights";
import type { TripSummary } from "@/lib/ledger/summary";
import type { LocalExpense, LocalMember, LocalSettlement, LocalTopup, LocalTrip, LocalWallet } from "@/lib/local/types";
import { todayLocal } from "@/lib/local/repo";
import { formatMoney } from "@/lib/money/money";
import { csvFileName, tripCsv } from "@/lib/export/csv";
import { groupSummaryText, guestLink } from "@/lib/share/messages";
import { saveTextFile, shareText } from "@/lib/share/device";
import { Avatar, Empty, Money, toast } from "./ui";
import { categoryOf } from "./categories";

const BAR_PX = 90; // tallest bar; the day label below takes 14px

export function InsightsPanel({ trip, members, expenses, settlements, wallets = [], topups = [], summary, onEditTrip }: {
  trip: LocalTrip; members: LocalMember[]; expenses: LocalExpense[]; settlements: LocalSettlement[]; wallets?: LocalWallet[]; topups?: LocalTopup[];
  summary: TripSummary; onEditTrip: () => void;
}) {
  const base = trip.baseCurrency;
  const today = todayLocal();
  const live = useMemo(() => expenses.filter((e) => !e.deleted), [expenses]);
  const cats = useMemo(() => byCategory(expenses), [expenses]);
  const days = useMemo(() => byDay(expenses), [expenses]);
  const people = useMemo(() => perPerson(members, expenses), [members, expenses]);
  const budget = useMemo(() => budgetState(trip, expenses, today), [trip, expenses, today]);
  const fx = useMemo(() => fxCost(expenses, base), [expenses, base]);
  const top = useMemo(() => biggest(expenses), [expenses]);
  const nameOf = (id: string) => {
    const m = members.find((x) => x.id === id);
    return m?.isOwner ? "You" : m?.displayName ?? "Someone";
  };
  const money = (v: bigint) => formatMoney(v, base);

  async function exportCsv() {
    const csv = tripCsv({ trip, members, expenses, settlements, wallets, topups, summary, categoryLabel: (c) => categoryOf(c).label });
    await saveTextFile(csvFileName(trip), csv, "text/csv");
  }
  async function shareSummary() {
    const link = trip.shareToken ? guestLink(window.location.origin, trip.shareToken) : null;
    const text = groupSummaryText({ trip, transfers: summary.transfers, totalSpent: summary.totalSpent, nameOf: (id) => members.find((m) => m.id === id)?.displayName ?? "Someone", link });
    const r = await shareText(text, trip.name);
    if (r === "copied") toast("Summary copied. Paste it in your group chat.");
  }

  if (live.length === 0) {
    return (
      <div className="space-y-4">
        <Empty title="Nothing to chart yet" body="Spending by day, category and person shows up here as you log expenses." />
        {!trip.budget ? <button className="btn btn-quiet w-full" onClick={onEditTrip}>Set a trip budget</button> : null}
      </div>
    );
  }

  // Daily allowance for the chart: the budget spread evenly over the trip's days.
  const tripDays = trip.startDate && trip.endDate ? daysBetween(trip.startDate, trip.endDate) + 1 : null;
  const allowance = budget && tripDays && tripDays > 0 ? budget.budget / BigInt(tripDays) : null;
  const maxDay = days.reduce((m, d) => (d.amount > m ? d.amount : m), 0n);
  const scale = allowance && allowance > maxDay ? allowance : maxDay || 1n;
  const pctOf = (v: bigint, of: bigint) => (of > 0n ? Number((v * 1000n) / of) / 10 : 0);
  const maxPerson = people.reduce((m, p) => (p.paid > m ? p.paid : p.consumed > m ? p.consumed : m), 0n) || 1n;
  const avgMarkup = fx.items.length ? fx.items.reduce((s, i) => s + i.markupPct, 0) / fx.items.length : 0;

  return (
    <div className="space-y-6">
      {budget ? (
        <section className="card p-4" aria-label="Budget">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h2 className="display text-[18px] font-bold">Budget</h2>
            <button className="text-[13px] text-brand" onClick={onEditTrip}>Change</button>
          </div>
          <p className="mb-2 text-[15px]">
            <Money minor={budget.spent} currency={base} className="font-semibold" /> of <Money minor={budget.budget} currency={base} /> · {Math.round(budget.pct)}%
          </p>
          <div className={`meter ${budget.status === "over" ? "is-over" : budget.status === "tight" ? "is-tight" : ""}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(budget.pct))} aria-label="Budget used">
            <span style={{ width: `${Math.min(100, budget.pct)}%` }} />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-3">
            <div className="stat"><span>{budget.left < 0n ? "Over by" : "Left"}</span><Money minor={budget.left < 0n ? -budget.left : budget.left} currency={base} className={`font-semibold ${budget.left < 0n ? "text-owe" : ""}`} /></div>
            {budget.left < 0n || budget.daysLeft === 0 ? (
              <div className="stat"><span>Days left</span><span className="font-semibold">{budget.daysLeft ?? "–"}</span></div>
            ) : (
              <div className="stat"><span>{budget.daysLeft !== null ? `Per day, ${budget.daysLeft} left` : "Per day so far"}</span>
                <Money minor={budget.perDayLeft ?? budget.dailyAverage} currency={base} className="font-semibold" /></div>
            )}
            <div className="stat"><span>Daily average</span><Money minor={budget.dailyAverage} currency={base} className="font-semibold" /></div>
          </div>
          <p className={`mt-3 text-[13px] ${budget.status === "ok" ? "text-muted" : "text-owe"}`}>
            {budget.status === "over" ? `You're ${money(-budget.left)} over budget.` :
             budget.projected !== null && budget.projected > budget.budget ? `At this pace the trip comes to about ${money(budget.projected)}.` :
             budget.daysLeft === null ? "Add trip dates to get a daily allowance." :
             budget.daysLeft === 0 ? "The trip has ended." : "On track."}
          </p>
        </section>
      ) : (
        <button className="btn btn-quiet w-full" onClick={onEditTrip}>Set a trip budget for a daily allowance</button>
      )}

      {days.length > 1 ? (
        <section aria-label="Spending by day">
          <h2 className="display mb-1 text-[18px] font-bold">By day</h2>
          <p className="text-[13px] text-muted">
            Busiest: {new Date(`${days.reduce((a, b) => (b.amount > a.amount ? b : a)).date}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
            {allowance ? ` · dashed line is ${money(allowance)}/day` : ""}
          </p>
          <div className="days" role="img" aria-label={`Daily spending over ${days.length} days`}>
            {allowance ? <span className="allowance" style={{ bottom: `${14 + (pctOf(allowance, scale) / 100) * BAR_PX}px` }} aria-hidden /> : null}
            {days.map((d) => (
              <div key={d.date} className={`day ${allowance && d.amount > allowance ? "is-over" : ""}`} title={`${d.date}: ${money(d.amount)}`}>
                <span style={{ height: `${Math.max(2, (pctOf(d.amount, scale) / 100) * BAR_PX)}px` }} />
                <span>{Number(d.date.slice(8))}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section aria-label="Spending by category">
        <h2 className="display mb-2 text-[18px] font-bold">Where it went</h2>
        <ul className="card divide-y divide-[var(--border)]">
          {cats.map((c) => {
            const meta = categoryOf(c.category);
            const pct = pctOf(c.amount, summary.totalSpent);
            return (
              <li key={c.category} className="px-3 py-2.5">
                <div className="mb-1.5 flex items-center gap-2 text-[15px]">
                  <meta.Icon size={16} className="text-muted" />
                  <span className="flex-1">{meta.label} <span className="text-[13px] text-muted">· {c.count}</span></span>
                  <Money minor={c.amount} currency={base} className="font-semibold" />
                  <span className="num w-11 text-right text-[13px] text-muted">{Math.round(pct)}%</span>
                </div>
                <div className="hbar" style={{ width: `${pct}%` }} />
              </li>
            );
          })}
        </ul>
      </section>

      {people.length > 1 ? (
        <section aria-label="Paid versus share">
          <h2 className="display mb-1 text-[18px] font-bold">Paid vs their share</h2>
          <p className="mb-2 text-[13px] text-muted">The gap between the two is what they&apos;re owed or owe.</p>
          <ul className="card divide-y divide-[var(--border)]">
            {people.map((p) => (
              <li key={p.memberId} className="flex items-center gap-3 px-3 py-2.5">
                <Avatar name={nameOf(p.memberId)} id={p.memberId} size={28} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex justify-between text-[14px]"><span className="truncate">{nameOf(p.memberId)}</span><span className="text-muted">paid <Money minor={p.paid} currency={base} className="text-ink" /></span></div>
                  <div className="hbar" style={{ width: `${pctOf(p.paid, maxPerson)}%` }} />
                  <div className="hbar is-muted" style={{ width: `${pctOf(p.consumed, maxPerson)}%` }} />
                  <div className="text-right text-[12px] text-muted">share <Money minor={p.consumed} currency={base} /></div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {fx.foreignCount > 0 ? (
        <section className="card p-4" aria-label="Card and forex markups">
          <h2 className="display text-[18px] font-bold">What forex really cost</h2>
          {fx.items.length > 0 ? (
            <>
              <p className="mt-1 text-[15px]">
                Card and exchange markups added <Money minor={fx.total < 0n ? 0n : fx.total} currency={base} className="font-semibold text-owe" /> across {fx.items.length} {fx.items.length === 1 ? "expense" : "expenses"}, about {avgMarkup.toFixed(1)}% over the official rate.
              </p>
              <ul className="mt-3 space-y-1 text-[13px]">
                {fx.items.slice(0, 3).map((i) => {
                  const e = live.find((x) => x.id === i.id)!;
                  return (
                    <li key={i.id} className="flex justify-between gap-3">
                      <span className="truncate">{e.title}</span>
                      <span className="num shrink-0 text-muted">{i.markupPct.toFixed(1)}% · {money(i.cost)}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
          {(() => {
            const byCard = new Map<string, { cost: bigint; pcts: number[] }>();
            for (const i of fx.items) {
              const e = live.find((x) => x.id === i.id);
              const key = e?.walletId ?? (e?.payMethod === "cash" ? "cash" : "other");
              const cur = byCard.get(key) ?? { cost: 0n, pcts: [] };
              byCard.set(key, { cost: cur.cost + i.cost, pcts: [...cur.pcts, i.markupPct] });
            }
            if (byCard.size < 2 && !wallets.length) return null;
            const label = (k: string) => { const w = wallets.find((x) => x.id === k); return w ? `${w.name}${w.last4 ? ` ••${w.last4}` : ""}` : k === "cash" ? "Cash" : "Other"; };
            return (
              <div className="mt-3 rounded-xl bg-sunken p-3">
                <p className="mb-1 text-[13px] font-semibold">By card</p>
                <ul className="space-y-1 text-[13px]">
                  {[...byCard.entries()].sort((a, b) => (a[1].cost > b[1].cost ? -1 : 1)).map(([k, v]) => (
                    <li key={k} className="flex justify-between gap-3">
                      <span className="truncate">{label(k)}</span>
                      <span className="num shrink-0 text-muted">{(v.pcts.reduce((a, b) => a + b, 0) / v.pcts.length).toFixed(1)}% · {money(v.cost)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}
          <p className="mt-2 text-[13px] text-muted">
            {fx.items.length < fx.foreignCount
              ? `For ${fx.foreignCount - fx.items.length} foreign ${fx.foreignCount - fx.items.length === 1 ? "expense" : "expenses"}, type what your card or forex card actually charged in ${base} to see the hidden markup.`
              : "Compared with the official daily rate on each day."}
          </p>
        </section>
      ) : null}

      <section className="grid grid-cols-2 gap-3 text-[14px]">
        {top ? (
          <div className="card stat p-3"><span>Biggest expense</span><span className="truncate font-semibold">{top.title}</span><Money minor={top.baseAmount} currency={base} className="text-muted" /></div>
        ) : null}
        <div className="card stat p-3"><span>Per person</span>
          <Money minor={summary.totalSpent / BigInt(Math.max(1, members.filter((m) => !m.deleted).length))} currency={base} className="font-semibold" />
          <span className="text-muted">over {days.length || 1} {days.length === 1 ? "day" : "days"}</span>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-2 pb-4">
        <button className="btn btn-quiet" onClick={() => void exportCsv()}><Download size={16} /> Spreadsheet</button>
        <button className="btn btn-quiet" onClick={() => void shareSummary()}><Share2 size={16} /> Share summary</button>
      </section>
    </div>
  );
}
