import type { Metadata } from "next";
import { cookies } from "next/headers";
import { GuestRemember } from "@/components/GuestRemember";
import { GuestLive } from "@/components/GuestLive";
import { GuestSignIn, GuestSignOut } from "@/components/GuestSignIn";
import { canSee, cookieName, proofQuery, viewerFor, type Viewer } from "@/lib/share/keys";
import QRCode from "qrcode";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { expenseFromRow, memberFromRow, settlementFromRow, tripFromRow } from "@/lib/local/rows";
import { summarise } from "@/lib/ledger/summary";
import { couplesFromRows, partnersOf } from "@/lib/couples";
import { topupTransfers } from "@/lib/ledger/wallets";
import { topupFromRow, walletFromRow } from "@/lib/local/rows";
import { formatMoney, toDecimalString } from "@/lib/money/money";
import { buildUpiLink } from "@/lib/upi";
import { upiNote } from "@/lib/share/messages";
import type { LocalMember } from "@/lib/local/types";
import { planCheckFromRow, planItemFromRow } from "@/lib/local/rows";
import { GuestPlan } from "@/components/GuestPlan";
import { GuestExpense, type MyRequest } from "@/components/GuestExpense";
import { GuestCheckin, GuestRecap } from "@/components/V14Bits";
import { daySummaries, daysToJson } from "@/lib/checkin";
import { recap, recapToJson } from "@/lib/recap";
import { cleanVotes } from "@/lib/plan/votes";
import { addressForTranslation, stayAddress } from "@/lib/plan/driver";
import { getTranslations } from "@/lib/google/translations";
import { COMMON_CURRENCIES } from "@/lib/money/currencies";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Who this page is for: a person who signed in on this phone with their date of birth, or opened their
 * own personal link (?p= with ?k=), or a home-screen icon (?p= with ?s=). "verified" means they proved
 * it, which their page, private documents, ticks and adds need. A ?p= without proof only picks whose
 * date of birth the page asks for.
 */
async function whoIsIt(admin: NonNullable<ReturnType<typeof getAdminSupabase>>, token: string, q: { p?: string; k?: string; s?: string }, switching: boolean): Promise<Viewer> {
  if (switching) return { memberId: null, verified: false, fromLink: false, proof: null };
  return viewerFor(admin, token, q, (await cookies()).get(cookieName(token))?.value);
}

export async function generateMetadata({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ p?: string; k?: string; s?: string; switch?: string }> }): Promise<Metadata> {
  const { token } = await params;
  const { p, k, s, switch: sw } = await searchParams;
  const admin = UUID.test(token) ? getAdminSupabase() : null;
  const who = admin ? await whoIsIt(admin, token, { p, k, s }, !!sw) : null;
  // The home-screen icon opens this person's own page, signed in (only once they've proved who they are).
  const q = who?.verified && who.memberId ? proofQuery(who.memberId, who.proof) : "";
  return {
    title: "Trip plan and balances · NomadLedger",
    robots: { index: false, follow: false },
    manifest: UUID.test(token) ? `/g/${token}/manifest${q ? `?${q}` : ""}` : undefined,
    appleWebApp: { capable: true, title: "Our trip", statusBarStyle: "default" },
  };
}

export default async function GuestPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ p?: string; k?: string; s?: string; claimed?: string; claim_error?: string; switch?: string; all?: string }> }) {
  const { token } = await params;
  const { p, k, s: sk, claimed, claim_error: claimError, switch: switching, all } = await searchParams;
  if (!UUID.test(token)) return <Message title="Link not found" body="Check the link, or ask the trip owner for a new one." />;

  const admin = getAdminSupabase();
  if (!admin) return <Message title="Sharing isn't set up yet" body="The trip owner needs to add SUPABASE_SECRET_KEY in Vercel." />;

  const { data: tripRow, error: tripErr } = await admin.from("trips").select("*").eq("share_token", token).eq("deleted", false).maybeSingle();
  if (tripErr) return <Message title="Can't load this trip right now" body="The server is having a moment. Try again in a minute." />;
  if (!tripRow) return <Message title="This link isn't active" body="It may have been turned off, or the trip hasn't synced yet. Ask the owner for a new link." />;

  const [{ data: m }, { data: e }, { data: s }, { data: c }, { data: w }, { data: tu }, { data: pi }, { data: pc }, { data: iv }] = await Promise.all([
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
    // 👍 on ideas (none before migration 014: an error here just means no votes).
    admin.from("idea_votes").select("item_id, member_id, created_at").eq("trip_id", tripRow.id).eq("voted", true).order("created_at", { ascending: true }),
  ]);
  // Couples settle with each other first (none before migration 016: an error here just means none).
  const { data: cm } = await admin.from("couple_members").select("couple_id, member_id").eq("trip_id", tripRow.id);
  const wallets = (w ?? []).map(walletFromRow);
  const topups = (tu ?? []).map(topupFromRow);
  const pendingClaims = (c ?? []) as Array<{ from_member_id: string; to_member_id: string; amount: number | string }>;
  const trip = tripFromRow(tripRow);
  const allMembers = (m ?? []).map(memberFromRow);
  const members = allMembers.filter((x) => !x.deleted);
  const expenses = (e ?? []).map(expenseFromRow);
  const settlements = (s ?? []).map(settlementFromRow);
  const sum = summarise(trip, allMembers, expenses, settlements, topupTransfers(topups, wallets), partnersOf(couplesFromRows((cm ?? []) as Array<{ couple_id: string; member_id: string }>)));
  const cardSpent = (id: string) => expenses.filter((x) => x.walletId === id).reduce((a, x) => a + BigInt(x.baseAmount), 0n);
  const name = (id: string) => allMembers.find((x) => x.id === id)?.displayName ?? "Someone";
  const money = (v: bigint) => formatMoney(v, trip.baseCurrency);
  const signedIn = await whoIsIt(admin, token, { p, k, s: sk }, !!switching);
  const signedInMember = signedIn.verified && signedIn.memberId ? allMembers.find((x) => x.id === signedIn.memberId) : undefined;
  // ?all=1: the whole trip, as anyone with the link sees it, even when this phone is signed in.
  const who: Viewer = all ? { memberId: null, verified: false, fromLink: false, proof: null } : signedIn;
  // Only a person who proved who they are gets their own page. A personal link keeps working for
  // someone removed from the trip (they may still owe); a remembered phone doesn't.
  const me: LocalMember | undefined = who.verified && who.memberId ? allMembers.find((x) => x.id === who.memberId && (who.fromLink || !x.deleted)) : undefined;
  const verified = !!me && !me.deleted;
  const proof = verified ? who.proof ?? null : null;
  // Named in the link (or remembered from before v13) but not proved yet: ask that person's date of birth.
  const ask = !me && !all && who.memberId ? allMembers.find((x) => x.id === who.memberId && !x.deleted && !x.isOwner)?.id ?? null : null;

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
  const votes = cleanVotes(Object.fromEntries(Object.entries(((iv ?? []) as Array<{ item_id: string; member_id: string }>).reduce<Record<string, string[]>>((a, r) => {
    (a[r.item_id] ??= []).push(r.member_id); return a;
  }, {}))));
  // Stay addresses in Sinhala and Tamil, rendered into the page so the saved copy has them offline.
  // Kept in the database after the first time; a slow Google holds the page up 3 seconds at most.
  const addresses = planItems.filter((x) => x.kind === "stay").map((x) => addressForTranslation(stayAddress(x.note))).filter((x): x is string => !!x);
  const translations = addresses.length ? await getTranslations(admin, addresses, undefined, 3000).catch(() => ({})) : {};
  const plan = planItems.length ? (
    <GuestPlan token={token} tripId={trip.id} tripName={trip.name} meId={me && !me.deleted ? me.id : null} verified={verified}
      auth={verified && proof ? { p: me!.id, ...proof } : null}
      people={members.map((x) => ({ id: x.id, name: x.displayName, isOwner: x.isOwner }))}
      items={planItems} checks={planChecks} votes={votes} translations={translations}
      defaultView={firstStop && todayHere < firstStop && planItems.some((x) => x.kind === "pack") ? "packing" : "itinerary"} />
  ) : null;
  const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const ownerFirst = members.find((x) => x.isOwner)?.displayName.split(/\s+/)[0] ?? "the trip owner";
  // v14: a signed-in friend's own expense requests (none before migration 014).
  const { data: rq } = verified && me ? await admin.from("expense_requests").select("id, title, amount_minor, currency, local_date, status, created_at, decided_at")
    .eq("trip_id", trip.id).eq("member_id", me.id).order("created_at", { ascending: false }).limit(30) : { data: null };
  const myRequests = ((rq ?? []) as Array<MyRequest & { decided_at: string | null }>)
    .filter((x) => x.status === "pending" || !x.decided_at || Date.now() - new Date(x.decided_at).getTime() < 14 * 86_400_000)
    .map((x) => ({ ...x, amount_minor: String(x.amount_minor) }));
  // The latest expense's currency first (LKR once the trip is under way), then the trip's own and the
  // other used ones, then every other currency the app knows.
  const expenseCurrencies = [...new Set([...expenses.slice(0, 1).map((x) => x.originalCurrency), trip.baseCurrency, ...expenses.map((x) => x.originalCurrency), ...COMMON_CURRENCIES.map((c) => c.code)])]
    .filter((c) => COMMON_CURRENCIES.some((k) => k.code === c));

  return (
    <main className="mx-auto max-w-[560px] px-4 py-6">
      <section className="pass mb-5">
        <div className="pass-main">
          <p className="pass-kicker">{trip.emoji} {trip.name}</p>
          {me ? (
            <>
              <p className="pass-amount text-[34px]">{myBalance < 0n ? money(-myBalance) : myBalance > 0n ? money(myBalance) : "All square"}</p>
              <p className="pass-kicker mt-1">{myBalance < 0n ? `${first}, this is what you owe` : myBalance > 0n ? `${first}, you're owed this` : `${first}, you're settled up`}</p>
              {/* Paying is the thing friends do most; the plan sits above it, so jump straight there. */}
              {transfers.some((t) => t.from === me.id) ? (
                <a href="#settle" className="mt-3 inline-flex min-h-[40px] items-center rounded-xl bg-[var(--on-brand)] px-4 text-[15px] font-semibold text-brand">Pay now ↓</a>
              ) : null}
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
      {/* Opened from a personal link or the home-screen icon: remember the person on this phone. */}
      <GuestRemember token={token} meId={verified && who.fromLink ? me!.id : null} proofKey={verified && who.fromLink && proof ? ("k" in proof ? proof.k : proof.s) : null} />
      {me && !me.deleted ? (
        <div className="-mt-3 mb-4 flex justify-end"><GuestSignOut token={token} first={first ?? "you"} /></div>
      ) : all && signedInMember ? (
        <p className="-mt-3 mb-4 text-right text-[14px]"><a className="inline-flex min-h-[44px] items-center font-semibold text-brand" href={`/g/${token}`}>Back to your page</a></p>
      ) : null}

      {claimed ? (
        <p className="mb-5 rounded-xl border border-line bg-card p-3 text-[14px]" role="status">Thanks! Your payment is waiting to be confirmed. Balances update once it is.</p>
      ) : null}
      {claimError ? (
        <p className="mb-5 rounded-xl border border-line bg-card p-3 text-[14px] text-owe" role="alert">{claimError}</p>
      ) : null}

      {!me && !(all && signedInMember) ? (
        <GuestSignIn token={token} ask={ask} ownerFirst={members.find((x) => x.isOwner)?.displayName.split(/\s+/)[0] ?? "the trip owner"}
          people={members.filter((x) => !x.isOwner).map((x) => ({ id: x.id, name: x.displayName }))} />
      ) : null}

      {!trip.closedAt ? <GuestCheckin days={daysToJson(daySummaries(expenses))} currency={trip.baseCurrency} /> : null}
      {verified && me && !trip.closedAt ? (
        <GuestExpense token={token} meId={me.id} auth={proof ? { p: me.id, ...proof } : null} ownerFirst={ownerFirst} mine={myRequests}
          people={members.map((x) => ({ id: x.id, name: x.displayName }))} currencies={expenseCurrencies} />
      ) : null}
      {!trip.closedAt ? plan : null}
      <GuestRecap recap={recapToJson(recap(trip, allMembers, expenses, planItems, planChecks, todayHere))} tripName={`${trip.emoji} ${trip.name}`.trim()} currency={trip.baseCurrency} />

      <h2 id="settle" className="display mb-2 scroll-mt-4 text-[20px] font-bold">{me ? (transfers.length ? "To settle up" : "Nothing to pay") : "Who pays whom"}</h2>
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
                  <span>{x.displayName}</span>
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
