import type { Metadata } from "next";
import QRCode from "qrcode";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { expenseFromRow, memberFromRow, settlementFromRow, tripFromRow } from "@/lib/local/rows";
import { summarise } from "@/lib/ledger/summary";
import { formatMoney, toDecimalString } from "@/lib/money/money";
import { buildUpiLink } from "@/lib/upi";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Trip balances · NomadLedger", robots: { index: false, follow: false } };

export default async function GuestPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(token)) return <Message title="Link not found" body="Check the link, or ask the trip owner for a new one." />;

  const admin = getAdminSupabase();
  if (!admin) return <Message title="Sharing isn't set up yet" body="The trip owner needs to add SUPABASE_SECRET_KEY in Vercel." />;

  const { data: tripRow } = await admin.from("trips").select("*").eq("share_token", token).eq("deleted", false).maybeSingle();
  if (!tripRow) return <Message title="This link isn't active" body="It may have been turned off, or the trip hasn't synced yet. Ask the owner for a new link." />;

  const [{ data: m }, { data: e }, { data: s }] = await Promise.all([
    admin.from("members").select("*").eq("trip_id", tripRow.id),
    admin.from("expenses").select("*").eq("trip_id", tripRow.id).eq("deleted", false).order("local_date", { ascending: false }),
    admin.from("settlements").select("*").eq("trip_id", tripRow.id).eq("deleted", false),
  ]);
  const trip = tripFromRow(tripRow);
  const allMembers = (m ?? []).map(memberFromRow);
  const members = allMembers.filter((x) => !x.deleted);
  const expenses = (e ?? []).map(expenseFromRow);
  const settlements = (s ?? []).map(settlementFromRow);
  const sum = summarise(trip, allMembers, expenses, settlements);
  const name = (id: string) => allMembers.find((x) => x.id === id)?.displayName ?? "Someone";

  const transfers = await Promise.all(
    sum.transfers.map(async (t) => {
      const to = allMembers.find((x) => x.id === t.to);
      const link = trip.baseCurrency === "INR" && to?.upiId
        ? buildUpiLink({ upiId: to.upiId, name: to.displayName, amount: toDecimalString(t.amount, "INR"), note: trip.name })
        : null;
      const qr = link ? await QRCode.toDataURL(link, { margin: 1, width: 200 }) : null;
      return { ...t, link, qr, upiId: to?.upiId ?? null };
    }),
  );

  return (
    <main className="mx-auto max-w-[560px] px-4 py-6">
      <section className="pass mb-5">
        <div className="pass-main">
          <p className="pass-kicker">Shared trip</p>
          <p className="pass-amount text-[30px]"><span aria-hidden>{trip.emoji} </span>{trip.name}</p>
        </div>
        <div className="pass-stub">
          <span className="pass-kicker">Spent</span>
          <span className="display num text-[17px] font-bold">{formatMoney(sum.totalSpent, trip.baseCurrency)}</span>
        </div>
      </section>

      <h2 className="display mb-2 text-[20px] font-bold">Who pays whom</h2>
      {transfers.length === 0 ? (
        <p className="card p-4 text-muted">Everyone is square.</p>
      ) : (
        <ul className="space-y-3">
          {transfers.map((t) => (
            <li key={`${t.from}-${t.to}`} className="card p-4">
              <p className="text-[16px]"><strong>{name(t.from)}</strong> pays <strong>{name(t.to)}</strong></p>
              <p className="display num text-[26px] font-extrabold">{formatMoney(t.amount, trip.baseCurrency)}</p>
              {t.link ? (
                <div className="mt-3">
                  <a className="btn btn-primary w-full" href={t.link}>Pay with UPI</a>
                  {t.qr ? <img src={t.qr} alt={`UPI QR code to pay ${name(t.to)}`} width={170} height={170} className="mx-auto mt-3 rounded-lg bg-white p-2" /> : null}
                  <p className="mt-2 text-center text-[12px] text-muted">UPI ID: {t.upiId}</p>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <h2 className="display mb-2 mt-8 text-[20px] font-bold">Balances</h2>
      <ul className="card divide-y divide-[var(--border)]">
        {members.map((x) => {
          const v = sum.balances[x.id] ?? 0n;
          return (
            <li key={x.id} className="flex justify-between px-4 py-3">
              <span>{x.displayName}</span>
              <span className={`num font-semibold ${v > 0n ? "text-owed" : v < 0n ? "text-owe" : "text-muted"}`}>
                {v > 0n ? "is owed " : v < 0n ? "owes " : ""}{formatMoney(v < 0n ? -v : v, trip.baseCurrency)}
              </span>
            </li>
          );
        })}
      </ul>

      <h2 className="display mb-2 mt-8 text-[20px] font-bold">Expenses</h2>
      <ul className="space-y-2">
        {expenses.map((x) => (
          <li key={x.id} className="card flex justify-between gap-3 p-3 text-[14px]">
            <span className="min-w-0">
              <span className="block truncate font-semibold">{x.title}</span>
              <span className="text-muted">{name(x.payerMemberId)} paid · {x.localDate}</span>
            </span>
            <span className="num shrink-0 font-semibold">{formatMoney(BigInt(x.originalAmount), x.originalCurrency)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-8 text-center text-[12px] text-muted">View only. Exchange rates: Frankfurter (frankfurter.dev).</p>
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
