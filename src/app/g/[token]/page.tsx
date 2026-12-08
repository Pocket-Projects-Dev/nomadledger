import type { Metadata } from "next";
import { cookies } from "next/headers";
import { GuestRemember } from "@/components/GuestRemember";
import { GuestLive } from "@/components/GuestLive";
import { canSee, personalKey, resolveViewer, type Viewer } from "@/lib/share/keys";
import QRCode from "qrcode";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { expenseFromRow, memberFromRow, settlementFromRow, tripFromRow } from "@/lib/local/rows";
import { summarise } from "@/lib/ledger/summary";
import { topupTransfers } from "@/lib/ledger/wallets";
import { topupFromRow, walletFromRow } from "@/lib/local/rows";
import { formatMoney, toDecimalString } from "@/lib/money/money";
import { buildUpiLink } from "@/lib/upi";
import { upiNote } from "@/lib/share/messages";
import type { LocalMember } from "@/lib/local/types";
import { planCheckFromRow, planItemFromRow } from "@/lib/local/rows";
import { GuestPlan } from "@/components/GuestPlan";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Who this page is for: ?p= (and their key ?k=) in the link, else whoever last opened their link
 * on this phone. "verified" means they hold that person's own key, which private documents need.
 */
async function whoIsIt(token: string, q: { p?: string; k?: string }, switching: boolean): Promise<Viewer> {
  if (switching) return { memberId: null, verified: false, fromLink: false };
  return resolveViewer(token, q, (await cookies()).get(`nl_me_${token}`)?.value);
}

export async function generateMetadata({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ p?: string; k?: string; switch?: string }> }): Promise<Metadata> {
  const { token } = await params;
  const { p, k, switch: sw } = await searchParams;
  const who = UUID.test(token) ? await whoIsIt(token, { p, k }, !!sw) : null;
  const key = who?.verified && who.memberId ? personalKey(token, who.memberId) : null;
  return {
    title: "Trip plan and balances · NomadLedger",
    robots: { index: false, follow: false },
    manifest: UUID.test(token) ? `/g/${token}/manifest${who?.memberId ? `?p=${who.memberId}${key ? `&k=${key}` : ""}` : ""}` : undefined,
    appleWebApp: { capable: true, title: "Our trip", statusBarStyle: "default" },
  };
}

export default async function GuestPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ p?: string; k?: string; claimed?: string; claim_error?: string; switch?: string; all?: string }> }) {
  const { token } = await params;
  const { p, k, claimed, claim_error: claimError, switch: switching, all } = await searchParams;
  if (!UUID.test(token)) return <Message title="Link not found" body="Check the link, or ask the trip owner for a new one." />;

  const admin = getAdminSupabase();
  if (!admin) return <Message title="Sharing isn't set up yet" body="The trip owner needs to add SUPABASE_SECRET_KEY in Vercel." />;

  const { data: tripRow, error: tripErr } = await admin.from("trips").select("*").eq("share_token", token).eq("deleted", false).maybeSingle();
  if (tripErr) return <Message title="Can't load this trip right now" body="The server is having a moment. Try again in a minute." />;
  if (!tripRow) return <Message title="This link isn't active" body="It may have been turned off, or the trip hasn't synced yet. Ask the owner for a new link." />;

  const [{ data: m }, { data: e }, { data: s }, { data: c }, { data: w }, { data: tu }, { data: pi }, { data: pc }] = await Promise.all([
    admin.from("members").select("*").eq("trip_id", tripRow.id),
    admin.from("expenses").select("*").eq("trip_id", tripRow.id).eq("deleted", false).order("local_date", { ascending: false }),
    admin.from("settlements").select("*").eq("trip_id", tripRow.id).eq("deleted", false).order("local_date", { ascending: false }),
    // Pending "I've paid" claims (none before migration 005: an error here just means no claims).
    admin.from("payment_claims").select("from_member_id, to_member_id, amount").eq("trip_id", tripRow.id).eq("status", "pending"),
    admin.from("wallets").select("*").eq("trip_id", tripRow.id).eq("deleted", false), // none before migration 006
    admin.from("topups").select("*").eq("trip_id", tripRow.id).eq("deleted", false),
    // The trip plan (none before migration 010: an error here just means no plan).
    admin.from("plan_items").select("*").eq("trip_id", tripRow.id).eq("deleted", false),
    admin.from("plan_checks").select("item_id, member_id, checked").eq("trip_id", tripRow.id),
  ]);
  const wallets = (w ?? []).map(walletFromRow);
  const topups = (tu ?? []).map(topupFromRow);
  const pendingClaims = (c ?? []) as Array<{ from_member_id: string; to_member_id: string; amount: number | string }>;
  const trip = tripFromRow(tripRow);
  const allMembers = (m ?? []).map(memberFromRow);
  const members = allMembers.filter((x) => !x.deleted);
  const expenses = (e ?? []).map(expenseFromRow);
  const settlements = (s ?? []).map(settlementFromRow);
  const sum = summarise(trip, allMembers, expenses, settlements, topupTransfers(topups, wallets));
  const cardSpent = (id: string) => expenses.filter((x) => x.walletId === id).reduce((a, x) => a + BigInt(x.baseAmount), 0n);
  const name = (id: string) => allMembers.find((x) => x.id === id)?.displayName ?? "Someone";
  const money = (v: bigint) => formatMoney(v, trip.baseCurrency);
  const who = await whoIsIt(token, { p, k }, !!switching || !!all);
  // A link keeps working for someone removed from the trip (they may still owe); a remembered phone doesn't.
  const me: LocalMember | undefined = who.memberId ? allMembers.find((x) => x.id === who.memberId && (who.fromLink || !x.deleted)) : undefined;
  const verified = !!me && !me.deleted && who.verified;
  const myKey = verified ? personalKey(token, me!.id) : null;

  const transfers = await Promise.all(
    sum.transfers
      .filter((t) => !me || t.from === me.id || t.to === me.id)
      .map(async (t) => {
        const to = allMembers.find((x) => x.id === t.to);
        const link = trip.baseCurrency === "INR" && to?.upiId
          ? buildUpiLink({ upiId: to.upiId, name: to.displayName, amount: toDecimalString(t.amount, "INR"), note: upiNote(trip) })
          : null;
        const qr = link ? await QRCode.toDataURL(link, { margin: 1, width: 200 }) : null;
        return { ...t, link, qr, upiId: to?.upiId ?? null };
      }),
  );

  const myBalance = me ? sum.balances[me.id] ?? 0n : 0n;
  const myExpenses = me ? expenses.filter((x) => x.shares[me.id] || x.payerMemberId === me.id) : expenses;
  const myPayments = me ? settlements.filter((x) => x.fromMemberId === me.id || x.toMemberId === me.id) : settlements;
  const first = me?.displayName.split(/\s+/)[0];
  const ownerId = members.find((x) => x.isOwner)?.id ?? null;
  // Documents for some people only never leave the server unless this is one of those people's own link.
  // Live refresh: the change stamp now (null before migration 011, which just turns live refresh off).
  const { data: stampNow, error: stampErr } = await admin.rpc("nl_trip_stamp", { p_token: token });
  const stamp = stampErr ? null : String(stampNow ?? 0);
  const planItems = (pi ?? []).filter((r) => canSee(r as { kind: string; assignee_ids?: unknown }, { ...who, verified }, ownerId)).map(planItemFromRow);
  const planChecks = (pc ?? []).map((r) => { const x = planCheckFromRow(r); return { itemId: x.itemId, memberId: x.memberId, checked: x.checked }; });
  // India and Sri Lanka share a clock; good enough to pick which plan section opens first.
  const todayHere = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const firstStop = planItems.filter((x) => x.kind === "base" && x.startsOn).map((x) => x.startsOn!).sort()[0];
  const plan = planItems.length ? (
    <GuestPlan token={token} tripId={trip.id} tripName={trip.name} meId={me && !me.deleted ? me.id : null} verified={verified}
      auth={verified && myKey ? { p: me!.id, k: myKey } : null}
      people={members.map((x) => ({ id: x.id, name: x.displayName, isOwner: x.isOwner }))}
      items={planItems} checks={planChecks}
      defaultView={firstStop && todayHere < firstStop && planItems.some((x) => x.kind === "pack") ? "packing" : "itinerary"} />
  ) : null;
  const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

  return (
    <main className="mx-auto max-w-[560px] px-4 py-6">
      <section className="pass mb-5">
        <div className="pass-main">
          <p className="pass-kicker">{trip.emoji} {trip.name}</p>
          {me ? (
            <>
              <p className="pass-amount text-[34px]">{myBalance < 0n ? money(-myBalance) : myBalance > 0n ? money(myBalance) : "All square"}</p>
              <p className="pass-kicker mt-1">{myBalance < 0n ? `${first}, this is what you owe` : myBalance > 0n ? `${first}, you're owed this` : `${first}, you're settled up`}</p>
            </>
          ) : (
            <p className="pass-amount text-[30px]">Shared trip</p>
          )}
        </div>
        <div className="pass-stub">
          <span className="pass-kicker">Trip total</span>
          <span className="display num text-[17px] font-bold">{money(sum.totalSpent)}</span>
        </div>
      </section>

      <GuestLive token={token} stamp={stamp} />
      <GuestRemember token={token} meId={me && !me.deleted ? me.id : null} personalKey={myKey} forget={!!switching} />
      {me ? (
        <p className="-mt-3 mb-4 text-right text-[13px] text-muted">Not {first}? <a className="text-brand underline-offset-2 hover:underline" href="?switch=1">Switch</a></p>
      ) : null}

      {claimed ? (
        <p className="mb-5 rounded-xl border border-line bg-card p-3 text-[14px]" role="status">Thanks! Your payment is waiting to be confirmed. Balances update once it is.</p>
      ) : null}
      {claimError ? (
        <p className="mb-5 rounded-xl border border-line bg-card p-3 text-[14px] text-owe" role="alert">{claimError}</p>
      ) : null}

      {!me ? (
        <section className="mb-6">
          <p className="mb-2 text-[15px] font-semibold">Who are you? See just your share:</p>
          <div className="flex flex-wrap gap-2">
            {members.filter((x) => !x.isOwner).map((x) => (
              <a key={x.id} className="chip" href={`?p=${x.id}`}>{x.displayName}</a>
            ))}
          </div>
        </section>
      ) : null}

      {!trip.closedAt ? plan : null}

      <h2 className="display mb-2 text-[20px] font-bold">{me ? (transfers.length ? "To settle up" : "Nothing to pay") : "Who pays whom"}</h2>
      {transfers.length === 0 ? (
        <p className="card p-4 text-muted">{me ? "You don't owe anyone right now." : "Everyone is square."}</p>
      ) : (
        <ul className="space-y-3">
          {transfers.map((t) => {
            const youPay = me && t.from === me.id;
            return (
              <li key={`${t.from}-${t.to}`} className="card p-4">
                <p className="text-[16px]">
                  {me ? (youPay ? <>Pay <strong>{name(t.to)}</strong></> : <><strong>{name(t.from)}</strong> pays you</>) : <><strong>{name(t.from)}</strong> pays <strong>{name(t.to)}</strong></>}
                </p>
                <p className="display num text-[26px] font-extrabold">{money(t.amount)}</p>
                {youPay ? (() => {
                  const claim = pendingClaims.find((x) => x.from_member_id === t.from && x.to_member_id === t.to);
                  return claim ? (
                    <p className="mt-2 rounded-lg bg-sunken p-2 text-[13px]">
                      You said you paid {money(BigInt(claim.amount))}. Waiting for {name(t.to)} to confirm it.
                    </p>
                  ) : null;
                })() : null}
                {t.link && (!me || youPay) ? (
                  <div className="mt-3">
                    <a className="btn btn-primary w-full" href={t.link}>Pay {money(t.amount)} with UPI</a>
                    {t.qr ? <img src={t.qr} alt={`UPI QR code to pay ${name(t.to)}`} width={170} height={170} className="mx-auto mt-3 rounded-lg bg-white p-2" /> : null}
                    <p className="mt-2 text-center text-[12px] text-muted">UPI ID: {t.upiId}. On a computer, scan the code with your phone. Tell {name(t.to)} once it&apos;s paid.</p>
                  </div>
                ) : youPay && !t.link ? (
                  <p className="mt-2 text-[13px] text-muted">{trip.baseCurrency === "INR" ? `${name(t.to)} hasn't added a UPI ID yet. Pay them directly.` : "Pay them directly; UPI works for rupee trips only."}</p>
                ) : null}
                {youPay && !pendingClaims.some((x) => x.from_member_id === t.from && x.to_member_id === t.to) ? (
                  <form method="post" action={`/g/${token}/claim`} className="mt-4 border-t border-line pt-3">
                    <input type="hidden" name="from" value={t.from} />
                    <input type="hidden" name="to" value={t.to} />
                    <label className="label" htmlFor={`paid-${t.to}`}>Already paid? Tell {name(t.to)}</label>
                    <div className="flex gap-2">
                      <input id={`paid-${t.to}`} name="amount" className="field num min-w-0 flex-1" inputMode="decimal" defaultValue={toDecimalString(t.amount, trip.baseCurrency)} aria-label="Amount you paid" />
                      <select name="method" className="field shrink-0" style={{ width: 112 }} defaultValue={t.link ? "upi" : "cash"} aria-label="How you paid">
                        <option value="upi">UPI</option><option value="cash">Cash</option><option value="bank">Bank</option><option value="other">Other</option>
                      </select>
                    </div>
                    <button className="btn btn-quiet mt-2 w-full">I&apos;ve paid this</button>
                    <p className="mt-1 text-[12px] text-muted">Only after the money has gone through. {name(t.to)} confirms it before balances change.</p>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {wallets.map((card) => {
        const put = topups.filter((t) => t.walletId === card.id);
        const total = put.reduce((a, t) => a + BigInt(t.amount), 0n);
        const mine = me ? put.filter((t) => t.memberId === me.id).reduce((a, t) => a + BigInt(t.amount), 0n) : 0n;
        const left = total - cardSpent(card.id);
        return (
          <section key={card.id} className="card mt-8 p-4">
            <h2 className="display text-[18px] font-bold">{card.name}</h2>
            <p className="text-[14px] text-muted">Shared card held by {name(card.holderMemberId)}. Top-ups count as money given to them; card spends count as paid by them.</p>
            <p className="mt-2 text-[15px]">
              {money(total)} put in · {money(cardSpent(card.id))} spent · <strong>{money(left < 0n ? -left : left)} {left < 0n ? "over" : "left"}</strong>
            </p>
            {me ? <p className="mt-1 text-[14px]">You put in <strong>{money(mine)}</strong>{mine > 0n ? ", already counted in what you owe above." : "."}</p> : null}
          </section>
        );
      })}

      {myPayments.length > 0 ? (
        <>
          <h2 className="display mb-2 mt-8 text-[20px] font-bold">Payments so far</h2>
          <ul className="card divide-y divide-[var(--border)]">
            {myPayments.map((x) => (
              <li key={x.id} className="flex justify-between gap-3 px-4 py-3 text-[14px]">
                <span>{name(x.fromMemberId)} paid {name(x.toMemberId)} <span className="text-muted">· {day(x.localDate)}</span></span>
                <span className="num shrink-0 font-semibold">{money(BigInt(x.amount))}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {!me ? (
        <>
          <h2 className="display mb-2 mt-8 text-[20px] font-bold">Balances</h2>
          <ul className="card divide-y divide-[var(--border)]">
            {members.map((x) => {
              const v = sum.balances[x.id] ?? 0n;
              return (
                <li key={x.id} className="flex justify-between px-4 py-3">
                  <a href={`?p=${x.id}`} className="underline-offset-2 hover:underline">{x.displayName}</a>
                  <span className={`num font-semibold ${v > 0n ? "text-owed" : v < 0n ? "text-owe" : "text-muted"}`}>
                    {v > 0n ? "is owed " : v < 0n ? "owes " : ""}{money(v < 0n ? -v : v)}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}

      <h2 className="display mb-2 mt-8 text-[20px] font-bold">{me ? "Your share of each expense" : "Expenses"}</h2>
      {myExpenses.length === 0 ? <p className="card p-4 text-muted">No expenses yet.</p> : (
        <ul className="space-y-2">
          {myExpenses.map((x) => (
            <li key={x.id} className="card flex justify-between gap-3 p-3 text-[14px]">
              <span className="min-w-0">
                <span className="block truncate font-semibold">{x.title}</span>
                <span className="text-muted">{x.walletId ? wallets.find((cw) => cw.id === x.walletId)?.name ?? "Card" : x.payerMemberId === me?.id ? "You" : name(x.payerMemberId)} paid {formatMoney(BigInt(x.originalAmount), x.originalCurrency)} · {day(x.localDate)}</span>
              </span>
              <span className="num shrink-0 text-right font-semibold">
                {me ? (x.shares[me.id] ? money(BigInt(x.shares[me.id])) : "not in it") : formatMoney(BigInt(x.originalAmount), x.originalCurrency)}
              </span>
            </li>
          ))}
        </ul>
      )}

      {trip.closedAt && plan ? <div className="mt-8">{plan}</div> : null}

      <p className="mt-8 text-center text-[12px] text-muted">
        {me ? <><a className="text-brand" href="?all=1">See the whole trip</a> · </> : null}
        {planItems.length ? "Balances are view only. " : "View only. "}Exchange rates: Frankfurter (frankfurter.dev).
      </p>
    </main>
  );
}

function Message({ title, body }: { title: string; body: string }) {
  return (
    <main className="mx-auto max-w-[480px] px-6 py-20 text-center">
      <h1 className="display text-[26px] font-extrabold">{title}</h1>
      <p className="mt-2 text-muted">{body}</p>
    </main>
  );
}
