import { NextResponse, type NextRequest } from "next/server";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { expenseFromRow, memberFromRow, settlementFromRow, tripFromRow } from "@/lib/local/rows";
import { summarise } from "@/lib/ledger/summary";
import { couplesFromRows, partnersOf } from "@/lib/couples";
import { topupTransfers } from "@/lib/ledger/wallets";
import { topupFromRow, walletFromRow } from "@/lib/local/rows";
import { CLAIM_LIMITS, validateClaim } from "@/lib/share/claims";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;
const METHODS = new Set(["upi", "cash", "bank", "other"]);

/** A friend taps "I've paid" on their page (a plain form, works without JavaScript). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const form = await req.formData().catch(() => null);
  const from = String(form?.get("from") ?? "");
  const to = String(form?.get("to") ?? "");
  const amount = String(form?.get("amount") ?? "");
  const method = METHODS.has(String(form?.get("method"))) ? String(form?.get("method")) : "upi";
  const note = String(form?.get("note") ?? "").trim().slice(0, 200) || null;

  const back = (q: Record<string, string>) => {
    const url = new URL(`/g/${token}`, req.url);
    if (UUID.test(from)) url.searchParams.set("p", from);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    return NextResponse.redirect(url, 303);
  };

  if (!UUID.test(token) || !UUID.test(from) || !UUID.test(to)) return back({ claim_error: "That link doesn't look right." });
  const admin = getAdminSupabase();
  if (!admin) return back({ claim_error: "Sharing isn't set up on this app yet." });

  const { data: tripRow, error } = await admin.from("trips").select("*").eq("share_token", token).eq("deleted", false).maybeSingle();
  if (error) return back({ claim_error: "Couldn't reach the server. Try again in a minute." });
  if (!tripRow) return back({ claim_error: "This link isn't active any more." });

  const [{ data: m }, { data: e }, { data: s }, { data: w }, { data: tu }] = await Promise.all([
    admin.from("members").select("*").eq("trip_id", tripRow.id),
    admin.from("expenses").select("*").eq("trip_id", tripRow.id).eq("deleted", false),
    admin.from("settlements").select("*").eq("trip_id", tripRow.id).eq("deleted", false),
    admin.from("wallets").select("*").eq("trip_id", tripRow.id), // none before migration 006
    admin.from("topups").select("*").eq("trip_id", tripRow.id).eq("deleted", false),
  ]);
  const { data: cm } = await admin.from("couple_members").select("couple_id, member_id").eq("trip_id", tripRow.id); // none before 016
  const trip = tripFromRow(tripRow);
  const members = (m ?? []).map(memberFromRow);
  const summary = summarise(trip, members, (e ?? []).map(expenseFromRow), (s ?? []).map(settlementFromRow),
    topupTransfers((tu ?? []).map(topupFromRow), (w ?? []).map(walletFromRow)),
    partnersOf(couplesFromRows((cm ?? []) as Array<{ couple_id: string; member_id: string }>)));
  const check = validateClaim({
    fromId: from, toId: to, amount, currency: trip.baseCurrency,
    memberIds: new Set(members.filter((x) => !x.deleted).map((x) => x.id)), transfers: summary.transfers,
  });
  if (!check.ok) return back({ claim_error: check.error });

  // Rate limits and duplicates: a pending claim for the same payment is reused, not repeated.
  const { data: pending, error: pErr } = await admin.from("payment_claims").select("id, from_member_id, to_member_id, amount, created_at").eq("trip_id", trip.id).eq("status", "pending");
  if (pErr) {
    const missing = pErr.code === "42P01" || pErr.code === "PGRST205" || /does not exist|schema cache/i.test(pErr.message);
    return back({ claim_error: missing ? "The trip owner needs to update the app before payments can be confirmed here." : "Couldn't reach the server. Try again in a minute." });
  }
  const rows = pending ?? [];
  if (rows.some((r) => r.from_member_id === from && r.to_member_id === to && String(r.amount) === check.amount.toString())) return back({ claimed: "1" });
  if (rows.length >= CLAIM_LIMITS.pendingPerTrip) return back({ claim_error: "There are a lot of payments waiting to be confirmed. Ask the trip owner to open the app." });
  const hourAgo = Date.now() - 3_600_000;
  if (rows.filter((r) => r.from_member_id === from && Date.parse(String(r.created_at)) > hourAgo).length >= CLAIM_LIMITS.perPersonPerHour) {
    return back({ claim_error: "That's several in a short time. Wait for the trip owner to confirm them." });
  }

  const { error: insErr } = await admin.from("payment_claims").insert({
    trip_id: trip.id, from_member_id: from, to_member_id: to, amount: check.amount.toString(), method, note,
  });
  if (insErr) return back({ claim_error: "Couldn't save that. Try again in a minute." });
  return back({ claimed: "1" });
}
