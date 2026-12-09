import type { NextRequest } from "next/server";
import { verifiedFriend } from "@/lib/share/guestAuth";
import { isUuid } from "@/lib/share/keys";
import { parseAmount } from "@/lib/money/money";
import { COMMON_CURRENCIES } from "@/lib/money/currencies";
import { reply } from "@/lib/server/owner";

export const dynamic = "force-dynamic";

/**
 * A friend sends an expense for the owner to add ("I paid ₹4,800 for dinner"). It's only a request:
 * nothing touches balances until the owner saves it as an expense from their own phone. Checked
 * again in the database (nl_guest_expense_request): the people must be on the trip, the amount above
 * zero, at most 50 waiting per person, and the id makes a resend from an offline queue safe.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply(415, { ok: false, error: "Send JSON." });
  const raw = await req.text().catch(() => "");
  if (raw.length > 6000) return reply(413, { ok: false, error: "That's too long." });
  let b: Record<string, unknown>;
  try { b = JSON.parse(raw) as Record<string, unknown>; } catch { return reply(400, { ok: false, error: "That didn't look right. Reload the page." }); }
  if (!b || typeof b !== "object") return reply(400, { ok: false, error: "That didn't look right. Reload the page." });

  const who = await verifiedFriend(req, token, { p: b.memberId, k: b.k, s: b.s });
  if (!who.ok) return reply(who.status, { ok: false, code: who.code, error: who.error });

  const id = String(b.id ?? "");
  const currency = String(b.currency ?? "").toUpperCase();
  if (!isUuid(id)) return reply(400, { ok: false, error: "That didn't look right. Reload the page." });
  // Only currencies the app knows (and can get a rate for): a typo like "XXQ" would leave the owner stuck.
  if (!COMMON_CURRENCIES.some((c) => c.code === currency)) return reply(400, { ok: false, error: "Pick a currency from the list." });
  const minor = parseAmount(String(b.amount ?? ""), currency);
  if (minor === null || minor <= 0n) return reply(400, { ok: false, error: "Type an amount above zero." });
  const title = String(b.title ?? "").trim().slice(0, 80);
  if (!title) return reply(400, { ok: false, error: "Say what it was for." });
  const payerId = b.payerId == null || b.payerId === "" ? who.memberId : String(b.payerId);
  if (!isUuid(payerId)) return reply(400, { ok: false, error: "Pick who paid." });
  const splitIds = Array.isArray(b.splitIds) ? b.splitIds.filter((x): x is string => typeof x === "string" && isUuid(x)).slice(0, 60) : [];
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 300) : "";

  const { data, error } = await who.admin.rpc("nl_guest_expense_request", {
    p_token: token, p_member: who.memberId,
    p_req: { id, amountMinor: minor.toString(), currency, title, category: String(b.category ?? "other"), localDate: String(b.localDate ?? ""), payerId, splitIds, note },
  });
  if (error) {
    const missing = error.code === "PGRST202" || error.code === "42883" || /could not find the function|does not exist/i.test(error.message);
    return reply(missing ? 409 : 502, { ok: false, error: missing ? "The trip owner needs to update the app before you can add expenses here." : "Couldn't reach the server. Try again in a minute." });
  }
  const res = data as { status?: string; error?: string; row?: Record<string, unknown> } | null;
  if (res?.status !== "applied") return reply(409, { ok: false, error: res?.error ?? "Couldn't send that." });
  return reply(200, { ok: true, id });
}
