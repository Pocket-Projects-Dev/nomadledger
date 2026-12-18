"use client";
import { useEffect, useState } from "react";
import { ArrowRight, BellRing, Share2, Trash2 } from "lucide-react";
import { v4 as uuidv4 } from "uuid";
import { acceptClaim, declineClaim, reopenClaim, saveSettlement, setSettlementDeleted, todayLocal, updateTrip } from "@/lib/local/repo";
import { groupSummaryText, guestLink, reminderText, upiNote } from "@/lib/share/messages";
import { shareText, whatsappUrl } from "@/lib/share/device";
import type { TripSummary } from "@/lib/ledger/summary";
import type { LocalClaim, LocalMember, LocalSettlement, LocalTrip } from "@/lib/local/types";
import { formatMoney, parseAmount, toDecimalString } from "@/lib/money/money";
import { buildUpiLink } from "@/lib/upi";
import { likelyDuplicates, sameRecentPayment } from "@/lib/ledger/payments";
import { Avatar, Empty, Money, RollingMoney, Segmented, Sheet, haptic, toast, useSubmit } from "./ui";

type Pending = { from: string; to: string; amount: bigint };

export function BalancesPanel({ trip, members, allMembers, settlements, claims, summary }: {
  trip: LocalTrip; members: LocalMember[]; allMembers: LocalMember[]; settlements: LocalSettlement[]; claims: LocalClaim[]; summary: TripSummary;
}) {
  const [settle, setSettle] = useState<Pending | null>(null);
  const [deciding, setDeciding] = useState<string | null>(null); // a claim being confirmed or declined: one tap only
  const dupes = likelyDuplicates(settlements);
  const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const member = (id: string) => allMembers.find((m) => m.id === id);
  const label = (id: string) => (member(id)?.isOwner ? "You" : member(id)?.displayName ?? "Someone");
  const paid = settlements.filter((s) => !s.deleted).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const plainName = (id: string) => member(id)?.displayName ?? "Someone";

  /**
   * Personal links need the trip's share link; create it on first use (it works once the trip syncs).
   * Synchronous on purpose: iPhone Safari only opens WhatsApp or the share sheet straight from a tap.
   */
  function shareToken(): string {
    if (trip.shareToken) return trip.shareToken;
    const token = uuidv4();
    void updateTrip(trip.id, { shareToken: token });
    toast("Share link created. It starts working once this trip syncs.");
    return token;
  }

  function remind(debtorId: string) {
    const debtor = member(debtorId);
    if (!debtor) return;
    const text = reminderText({
      trip, member: debtor, owes: summary.transfers.filter((t) => t.from === debtorId), nameOf: plainName,
      link: guestLink(window.location.origin, shareToken(), debtorId),
    });
    window.open(whatsappUrl(text), "_blank", "noopener");
  }

  async function shareAll() {
    const token = shareToken();
    const text = groupSummaryText({ trip, transfers: summary.transfers, totalSpent: summary.totalSpent, nameOf: plainName, link: guestLink(window.location.origin, token) });
    const r = await shareText(text, trip.name);
    if (r === "copied") toast("Copied. Paste it in your group chat.");
  }

  return (
    <div className="space-y-6">
      {claims.length > 0 ? (
        <section aria-label="Payments to confirm">
          <h2 className="display mb-1 text-[18px] font-bold">Did this arrive?</h2>
          <p className="mb-2 text-[13px] text-muted">Friends marked these as paid from their page. Check your UPI app or bank, then confirm.</p>
          <ul className="space-y-2">
            {claims.map((c, i) => {
              const already = sameRecentPayment(settlements, c.fromMemberId, c.toMemberId, BigInt(c.amount), Date.now());
              const twin = claims.slice(0, i).some((x) => x.fromMemberId === c.fromMemberId && x.toMemberId === c.toMemberId && x.amount === c.amount);
              const decide = (run: () => Promise<unknown>) => {
                if (deciding) return;
                setDeciding(c.id);
                void run().finally(() => setDeciding(null));
              };
              return (
              <li key={c.id} className="card border-[var(--accent)] p-3">
                <p className="text-[15px]">
                  <span className="font-semibold">{plainName(c.fromMemberId)}</span> says they paid {member(c.toMemberId)?.isOwner ? "you" : plainName(c.toMemberId)}{" "}
                  <Money minor={c.amount} currency={trip.baseCurrency} className="font-semibold" />
                </p>
                <p className="text-[12px] text-muted">
                  {methodLabel(c.method)} · {new Date(c.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                  {c.note ? ` · ${c.note}` : ""}
                </p>
                {twin && !already ? (
                  <p className="mt-1 text-[13px] text-owe">Same person and amount as the one above, probably sent twice. Confirm only one.</p>
                ) : null}
                {already ? (
                  <p className="mt-1 text-[13px] text-owe">
                    Already recorded {when(already.createdAt)}: the same amount from {plainName(c.fromMemberId)}. Only confirm if this is a second payment.
                  </p>
                ) : null}
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button className="btn btn-primary min-h-[38px] text-[14px]" disabled={!!deciding} onClick={() => decide(() =>
                    acceptClaim(c.id).then((id) => { if (!id) return; haptic(20); toast("Payment confirmed", { label: "Undo", run: () => void reopenClaim(c.id) }); }))}>It arrived</button>
                  <button className="btn btn-quiet min-h-[38px] text-[14px]" disabled={!!deciding} onClick={() => decide(() =>
                    declineClaim(c.id).then(() => toast("Marked as not received", { label: "Undo", run: () => void reopenClaim(c.id) })))}>Not received</button>
                </div>
              </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="display text-[18px] font-bold">Who pays whom</h2>
          <label className="flex items-center gap-2 text-[13px] text-muted">
            <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={trip.simplifyDebts} onChange={(e) => void updateTrip(trip.id, { simplifyDebts: e.target.checked })} />
            Fewest payments
          </label>
        </div>
        {summary.transfers.length === 0 ? (
          <Empty title="All square" body={summary.totalSpent > 0n ? "Nobody owes anybody. Nice." : "Balances appear here once you log expenses."} />
        ) : (
          <ul className="space-y-2">
            {summary.transfers.map((t) => (
              <li key={`${t.from}-${t.to}`} className="card flex items-center gap-3 p-3">
                <Avatar name={member(t.from)?.displayName ?? "?"} id={t.from} size={30} />
                <span className="min-w-0 flex-1 text-[15px]">
                  <span className="font-semibold">{label(t.from)}</span>
                  <ArrowRight size={14} className="mx-1.5 inline text-muted" aria-label="pays" />
                  <span className="font-semibold">{label(t.to)}</span>
                  <Money minor={t.amount} currency={trip.baseCurrency} className="block text-[15px]" />
                </span>
                {!member(t.from)?.isOwner ? (
                  <button className="grid size-[38px] shrink-0 place-items-center rounded-xl border border-line text-muted" onClick={() => remind(t.from)} aria-label={`Remind ${plainName(t.from)} on WhatsApp`}>
                    <BellRing size={17} />
                  </button>
                ) : null}
                <button className="btn btn-primary min-h-[38px] px-3 text-[14px]" onClick={() => setSettle({ from: t.from, to: t.to, amount: t.amount })}>Settle</button>
              </li>
            ))}
          </ul>
        )}
        {summary.transfers.length > 0 ? (
          <button className="btn btn-quiet mt-3 w-full" onClick={() => void shareAll()}><Share2 size={16} /> Send everyone their amounts</button>
        ) : null}
        {trip.simplifyDebts && summary.transfers.length > 0 ? (
          <p className="mt-2 text-[12px] text-muted">Debts are combined into the fewest payments. Recording a payment only changes its own line; new or edited expenses can still change who pays whom. Everyone ends up exactly where their own balance says.</p>
        ) : null}
      </section>

      <section>
        <h2 className="display mb-2 text-[18px] font-bold">Balances</h2>
        <ul className="card divide-y divide-[var(--border)]">
          {members.map((m) => {
            const v = summary.balances[m.id] ?? 0n;
            return (
              <li key={m.id} className="flex items-center gap-3 px-3 py-2.5">
                <Avatar name={m.displayName} id={m.id} size={28} />
                <span className="flex-1">{m.isOwner ? "You" : m.displayName}</span>
                <span className="text-right text-[13px]">
                  <span className="block text-muted">{v > 0n ? "is owed" : v < 0n ? "owes" : "settled"}</span>
                  <RollingMoney minor={v < 0n ? -v : v} currency={trip.baseCurrency} className={`font-semibold ${v > 0n ? "text-owed" : v < 0n ? "text-owe" : "text-muted"}`} />
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {paid.length > 0 ? (
        <section>
          <h2 className="display mb-2 text-[18px] font-bold">Payments recorded</h2>
          <ul className="space-y-2">
            {paid.map((s) => (
              <li key={s.id} className="card flex items-center gap-3 p-3 text-[14px]">
                <span className="flex-1">
                  {label(s.fromMemberId)} paid {label(s.toMemberId)} · <Money minor={s.amount} currency={trip.baseCurrency} className="font-semibold" />
                  <span className="block text-[12px] text-muted">{methodLabel(s.method)} · {Number.isNaN(Date.parse(s.createdAt)) ? s.localDate : when(s.createdAt)}{s.note ? ` · ${s.note}` : ""}</span>
                  {dupes.has(s.id) ? (
                    <span className="mt-1 block text-[12px] font-semibold text-owe">
                      Recorded twice? The same payment is also logged {when(dupes.get(s.id)!.createdAt)}. If it was only paid once, remove one.
                    </span>
                  ) : null}
                </span>
                <button
                  className="grid size-9 place-items-center rounded-lg text-muted"
                  aria-label="Remove payment"
                  onClick={() => {
                    void setSettlementDeleted(s.id, true);
                    toast("Payment removed", { label: "Undo", run: () => void setSettlementDeleted(s.id, false) });
                  }}
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <SettleSheet pending={settle} onClose={() => setSettle(null)} trip={trip} members={allMembers} settlements={settlements} />
    </div>
  );
}

const methodLabel = (m: LocalSettlement["method"]) => ({ upi: "UPI", cash: "Cash", bank: "Bank transfer", other: "Other" })[m];

function SettleSheet({ pending, onClose, trip, members, settlements }: { pending: Pending | null; onClose: () => void; trip: LocalTrip; members: LocalMember[]; settlements: LocalSettlement[] }) {
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<LocalSettlement["method"]>("upi");
  const [qr, setQr] = useState<string | null>(null);
  const [busy, submit] = useSubmit();

  const from = members.find((m) => m.id === pending?.from);
  const to = members.find((m) => m.id === pending?.to);
  const minor = parseAmount(amount || "0", trip.baseCurrency) ?? 0n;
  const isInr = trip.baseCurrency === "INR";
  const youPay = !!from?.isOwner;
  const youReceive = !!to?.isOwner;
  const upiLink = isInr && to?.upiId && minor > 0n
    ? buildUpiLink({ upiId: to.upiId, name: to.displayName, amount: toDecimalString(minor, "INR"), note: upiNote(trip) })
    : null;

  useEffect(() => {
    if (pending) { setAmount(toDecimalString(pending.amount, trip.baseCurrency)); setMethod(isInr ? "upi" : "bank"); }
  }, [pending, trip.baseCurrency, isInr]);

  useEffect(() => {
    let cancelled = false;
    if (!upiLink) { setQr(null); return; }
    void import("qrcode").then((QR) => QR.toDataURL(upiLink, { margin: 1, width: 220 })).then((url) => { if (!cancelled) setQr(url); }).catch(() => setQr(null));
    return () => { cancelled = true; };
  }, [upiLink]);

  if (!pending || !from || !to) return null;

  // WhatsApp doesn't make upi:// links tappable, so the request carries their personal web link instead.
  const request = reminderText({
    trip, member: from, owes: [{ from: from.id, to: to.id, amount: minor }],
    nameOf: (id) => members.find((m) => m.id === id)?.displayName ?? "me",
    link: trip.shareToken ? guestLink(window.location.origin, trip.shareToken, from.id) : null,
  }) + (to.upiId && !trip.shareToken ? `\nUPI: ${to.upiId}` : "");
  const over = minor > pending.amount;
  const already = minor > 0n ? sameRecentPayment(settlements, pending.from, pending.to, minor, Date.now()) : undefined;

  const record = () => submit(async () => {
    if (minor <= 0n || !pending) return;
    await saveSettlement({ tripId: trip.id, fromMemberId: pending.from, toMemberId: pending.to, amount: minor.toString(), method, note: null, localDate: todayLocal() });
    haptic(20);
    toast(`Recorded: ${from!.isOwner ? "You" : from!.displayName} paid ${to!.isOwner ? "you" : to!.displayName}`);
    onClose();
  });

  return (
    <Sheet open onClose={onClose} title={youReceive ? `${from.displayName} pays you` : youPay ? `You pay ${to.displayName}` : `${from.displayName} pays ${to.displayName}`}
      footer={<button className="btn btn-primary w-full" disabled={minor <= 0n || busy} onClick={() => void record()}>{youReceive ? "Record payment received" : "Record payment"}</button>}>
      <label className="label" htmlFor="settle-amount">Amount ({trip.baseCurrency})</label>
      <input id="settle-amount" className="field num text-[20px] font-semibold" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
      {minor > 0n && minor < pending.amount ? <p className="mt-1 text-[13px] text-muted">Partial payment. The rest stays as a balance.</p> : null}
      {over ? <p className="mt-1 text-[13px] text-owe">That&apos;s {formatMoney(minor - pending.amount, trip.baseCurrency)} more than this line. {trip.simplifyDebts ? <>The extra is passed on to whoever {from.isOwner ? "you" : from.displayName} still owe{from.isOwner ? "" : "s"}, or comes back.</> : "The extra flips the balance the other way."}</p> : null}
      {already ? (
        <p className="mt-2 rounded-xl bg-sunken p-3 text-[13px] text-owe">
          Already recorded {new Date(already.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}: {from.isOwner ? "you" : from.displayName} paid {to.isOwner ? "you" : to.displayName} this exact amount. Only record it again if it&apos;s a second payment.
        </p>
      ) : null}

      <p className="label mt-4">How</p>
      <Segmented label="Payment method" value={method} onChange={setMethod} options={[{ value: "upi", label: "UPI" }, { value: "cash", label: "Cash" }, { value: "bank", label: "Bank" }, { value: "other", label: "Other" }]} />

      {method === "upi" && youPay ? (
        upiLink ? (
          <div className="mt-4 rounded-xl bg-sunken p-4 text-center">
            <a className="btn btn-primary w-full" href={upiLink}>Open UPI app to pay {formatMoney(minor, "INR")}</a>
            {qr ? <img src={qr} alt={`UPI QR code to pay ${to.displayName}`} className="mx-auto mt-3 rounded-lg bg-white p-2" width={180} height={180} /> : null}
            <p className="mt-2 text-[12px] text-muted">On a computer, scan the code with your phone. Come back and record the payment once it goes through.</p>
          </div>
        ) : (
          <p className="mt-3 text-[13px] text-owe">{!isInr ? "UPI works for INR trips only." : `${to.displayName} has no UPI ID yet. Add it in People.`}</p>
        )
      ) : null}

      {youReceive ? (
        <div className="mt-4 rounded-xl bg-sunken p-4">
          <a className="btn btn-quiet w-full" href={`https://wa.me/?text=${encodeURIComponent(request)}`} target="_blank" rel="noreferrer">Ask on WhatsApp</a>
          {!to.upiId && isInr ? <p className="mt-2 text-[12px] text-muted">Add your UPI ID in Settings so the request includes it.</p> : null}
        </div>
      ) : null}
    </Sheet>
  );
}
