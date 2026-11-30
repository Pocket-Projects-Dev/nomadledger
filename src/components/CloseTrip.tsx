"use client";
import { useEffect, useMemo, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { BellRing, CheckCircle2, Lock } from "lucide-react";
import { getMeta, setMeta } from "@/lib/local/db";
import { saveExpense, todayLocal, updateTrip } from "@/lib/local/repo";
import { walletState } from "@/lib/ledger/wallets";
import { settleBoard } from "@/lib/ledger/closeout";
import type { TripSummary } from "@/lib/ledger/summary";
import type { LocalClaim, LocalExpense, LocalMember, LocalTopup, LocalTrip, LocalWallet } from "@/lib/local/types";
import { formatMoney, parseAmount } from "@/lib/money/money";
import { groupSummaryText, guestLink, reminderText } from "@/lib/share/messages";
import { shareText, whatsappUrl } from "@/lib/share/device";
import { Avatar, Money, Sheet, haptic, toast, useSubmit } from "./ui";

/** Personal links need the share link. Created synchronously so the share sheet still opens from the tap. */
function ensureToken(trip: LocalTrip): string {
  if (trip.shareToken) return trip.shareToken;
  const token = uuidv4();
  void updateTrip(trip.id, { shareToken: token });
  return token;
}

export function CloseTripSheet({ open, onClose, trip, members, wallets, topups, expenses, summary }: {
  open: boolean; onClose: () => void; trip: LocalTrip; members: LocalMember[]; wallets: LocalWallet[]; topups: LocalTopup[];
  expenses: LocalExpense[]; summary: TripSummary;
}) {
  const base = trip.baseCurrency;
  const [gotBack, setGotBack] = useState<Record<string, string>>({});
  const [busy, submit] = useSubmit();
  useEffect(() => { if (open) setGotBack({}); }, [open]);
  const cards = useMemo(() => wallets.filter((w) => !w.deleted).map((w) => ({ w, st: walletState(w, topups, expenses, base) })).filter(({ st }) => st.left > 0n), [wallets, topups, expenses, base]);
  const nameOf = (id: string) => (members.find((m) => m.id === id)?.isOwner ? "you" : members.find((m) => m.id === id)?.displayName ?? "someone");
  const losses = cards.map(({ w, st }) => {
    const v = gotBack[w.id]?.trim() ? parseAmount(gotBack[w.id], base) : null;
    return { w, st, got: v, loss: v !== null && v < st.left ? st.left - v : 0n };
  });

  const close = () => submit(async () => {
    const token = ensureToken(trip);
    const text = groupSummaryText({ trip, transfers: summary.transfers, totalSpent: summary.totalSpent, nameOf: (id) => members.find((m) => m.id === id)?.displayName ?? "Someone", link: guestLink(window.location.origin, token) });
    const shared = summary.transfers.length > 0 ? shareText(text, trip.name) : Promise.resolve("shared" as const);
    for (const l of losses) {
      if (l.loss <= 0n) continue;
      await saveExpense({
        tripId: trip.id, title: `${l.w.name}: leftover converted back`, category: "other", localDate: todayLocal(),
        originalAmount: l.loss.toString(), originalCurrency: base, fxRate: "1", fxRateDate: null, fxMethod: "same", payerMemberId: l.w.holderMemberId,
        split: { type: "equal", members: members.map((m) => m.id) }, notes: `Had ${formatMoney(l.st.left, base)} on the card, got back ${formatMoney(l.got!, base)}.`,
      });
    }
    await updateTrip(trip.id, { closedAt: new Date().toISOString() });
    haptic(30);
    if ((await shared) === "copied") toast("Trip closed. Summary copied: paste it in your group chat.");
    else toast("Trip closed. Settle-up is on the Expenses tab.");
    onClose();
  });

  return (
    <Sheet open={open} onClose={onClose} title="Close the trip"
      footer={<button className="btn btn-primary w-full" disabled={busy} onClick={() => void close()}>{summary.transfers.length ? "Close & send everyone their amounts" : "Close the trip"}</button>}>
      <p className="mb-4 text-[14px] text-muted">Closing stops new expenses and turns the trip into a settle-up board. You can reopen it any time.</p>
      {losses.map(({ w, st, loss }) => (
        <div key={w.id} className="card mb-4 p-3 text-[14px]">
          <p className="font-semibold">{formatMoney(st.left, base)} is left on {w.name}{st.leftInCard !== null ? ` (≈ ${formatMoney(st.leftInCard, w.currency)})` : ""}.</p>
          <p className="mt-1 text-muted">It&apos;s with {nameOf(w.holderMemberId)}, and the balances already count it.{w.currency !== base ? " If it was converted back for less, the difference can be shared:" : ""}</p>
          {w.currency !== base ? (
            <>
              <label className="label mt-3" htmlFor={`got-${w.id}`}>Got back in {base} (leave blank if keeping it)</label>
              <input id={`got-${w.id}`} className="field num" inputMode="decimal" value={gotBack[w.id] ?? ""} onChange={(e) => setGotBack({ ...gotBack, [w.id]: e.target.value.replace(/[^\d.,]/g, "") })} />
              {loss > 0n ? <p className="mt-1 text-owe">{formatMoney(loss, base)} lost converting back, split between everyone.</p> : null}
            </>
          ) : null}
        </div>
      ))}
      <p className="label">To settle</p>
      {summary.transfers.length === 0 ? <p className="text-[14px] text-muted">Everyone is already square.</p> : (
        <ul className="space-y-1 text-[14px]">
          {summary.transfers.map((t) => (
            <li key={`${t.from}-${t.to}`} className="flex justify-between gap-3">
              <span>{members.find((m) => m.id === t.from)?.displayName ?? "?"} → {nameOf(t.to)}</span>
              <Money minor={t.amount} currency={base} className="font-semibold" />
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

/** After closing: who still has to pay, who says they've paid, and when to nudge. */
export function SettleBoard({ trip, members, summary, claims }: { trip: LocalTrip; members: LocalMember[]; summary: TripSummary; claims: LocalClaim[] }) {
  const [nudged, setNudged] = useState<Record<string, string>>({});
  useEffect(() => { void getMeta<Record<string, string>>(`nudged:${trip.id}`).then((v) => setNudged(v ?? {})); }, [trip.id]);
  const rows = settleBoard(summary.transfers, claims, trip.closedAt ?? null, Date.now(), nudged);
  const name = (id: string) => members.find((m) => m.id === id)?.displayName ?? "Someone";
  const isOwner = (id: string) => !!members.find((m) => m.id === id)?.isOwner;

  function remind(from: string) {
    const m = members.find((x) => x.id === from);
    if (!m) return;
    const token = ensureToken(trip);
    const text = reminderText({ trip, member: m, owes: summary.transfers.filter((t) => t.from === from), nameOf: name, link: guestLink(window.location.origin, token, from) });
    window.open(whatsappUrl(text), "_blank", "noopener");
    const next = { ...nudged, [from]: new Date().toISOString() };
    setNudged(next);
    void setMeta(`nudged:${trip.id}`, next);
  }

  return (
    <section className="card mb-4 p-4" aria-label="Settle-up board">
      <div className="mb-2 flex items-center gap-2">
        <Lock size={16} className="text-muted" />
        <h2 className="display flex-1 text-[18px] font-bold">Settling up</h2>
        <button className="text-[13px] text-brand" onClick={() => { void updateTrip(trip.id, { closedAt: null }); toast("Trip reopened"); }}>Reopen</button>
      </div>
      {rows.length === 0 ? (
        <p className="flex items-center gap-2 text-[15px]"><CheckCircle2 size={18} className="text-owed" /> Everyone has settled up.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={`${r.from}-${r.to}`} className={`flex items-center gap-3 rounded-xl border p-2.5 ${r.nudge ? "border-[var(--accent)]" : "border-line"}`}>
              <Avatar name={name(r.from)} id={r.from} size={30} />
              <div className="min-w-0 flex-1 text-[14px]">
                <p className="truncate"><span className="font-semibold">{isOwner(r.from) ? "You" : name(r.from)}</span> → {isOwner(r.to) ? "you" : name(r.to)} · <Money minor={r.amount} currency={trip.baseCurrency} className="font-semibold" /></p>
                <p className="text-[12px] text-muted">{r.status === "claimed" ? "Says they've paid: confirm under Balances" : r.nudge ? "Still unpaid. Time for a reminder?" : "Not paid yet"}</p>
              </div>
              {!isOwner(r.from) && r.status !== "claimed" ? (
                <button className="grid size-[36px] shrink-0 place-items-center rounded-xl border border-line text-muted" onClick={() => remind(r.from)} aria-label={`Remind ${name(r.from)} on WhatsApp`}>
                  <BellRing size={16} />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
