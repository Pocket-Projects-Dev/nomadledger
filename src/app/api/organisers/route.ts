import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NEED_015, missingFn, ownerContext, reply } from "@/lib/server/owner";
import { isUuid } from "@/lib/share/keys";

export const dynamic = "force-dynamic";

type ListResult = { status: string; isOwner?: boolean; ownerMemberId?: string | null; organisers?: Array<{ memberId: string; addedAt: string; you: boolean }> };

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const failed = (e: { code?: string; message: string }) =>
  missingFn(e) ? reply(409, { error: NEED_015 }) : reply(502, { error: "Couldn't reach the server. Try again." });

async function list(admin: SupabaseClient, userId: string, tripId: string): Promise<ListResult | { error: { code?: string; message: string } }> {
  const { data, error } = await admin.rpc("nl_organisers_list", { p_user: userId, p_trip: tripId });
  if (error) return { error };
  return data as ListResult;
}
const view = (r: ListResult) => ({ isOwner: !!r.isOwner, ownerMemberId: r.ownerMemberId ?? null, organisers: r.organisers ?? [] });

/**
 * The account for an email, created if there isn't one (works with sign-ups off). The answer is the
 * same either way, and nothing about it goes back to the browser.
 */
async function accountFor(admin: SupabaseClient, email: string): Promise<string | null> {
  const created = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (created.data?.user?.id) return created.data.user.id;
  const { data, error } = await admin.rpc("nl_user_id_by_email", { p_email: email });
  if (error) throw error;
  return (data as string | null) ?? null;
}

/** Who runs this trip (owner and organisers can ask). */
export async function GET(req: NextRequest) {
  const tripId = req.nextUrl.searchParams.get("trip") ?? "";
  if (!isUuid(tripId)) return reply(400, { error: "Bad trip" });
  const o = await ownerContext();
  if ("error" in o) return o.error;
  const r = await list(o.admin, o.userId, tripId);
  if ("error" in r) return failed(r.error);
  if (r.status !== "ok") return reply(404, { error: "That trip isn't yours, or it hasn't synced yet." });
  return reply(200, view(r));
}

/** Owner only. {trip, member, email} adds; {trip, member, action: "remove"} removes. */
export async function POST(req: NextRequest) {
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply(415, { error: "Send JSON." });
  const body = (await req.json().catch(() => null)) as { trip?: string; member?: string; email?: string; action?: string } | null;
  const tripId = String(body?.trip ?? "");
  const memberId = String(body?.member ?? "");
  const remove = body?.action === "remove";
  if (!isUuid(tripId) || !isUuid(memberId)) return reply(400, { error: "That didn't look right." });
  const email = String(body?.email ?? "").trim().toLowerCase();
  if (!remove && (email.length > 254 || !EMAIL.test(email))) return reply(400, { error: "Type their email address." });

  const o = await ownerContext();
  if ("error" in o) return o.error;

  // Owner check first, so nobody else can make accounts through this route.
  const before = await list(o.admin, o.userId, tripId);
  if ("error" in before) return failed(before.error);
  if (before.status !== "ok" || !before.isOwner) return reply(403, { error: "Only the trip's owner can change organisers." });

  if (remove) {
    const { data, error } = await o.admin.rpc("nl_organiser_remove", { p_owner: o.userId, p_trip: tripId, p_member: memberId });
    if (error) return failed(error);
    const r = data as ListResult;
    if (r.status !== "ok") return reply(403, { error: "Only the trip's owner can change organisers." });
    return reply(200, view(r));
  }

  let userId: string | null;
  try {
    userId = await accountFor(o.admin, email);
  } catch (e) {
    return failed(e as { code?: string; message: string });
  }
  if (!userId) return reply(502, { error: "Couldn't set that up. Try again." });
  const { data, error } = await o.admin.rpc("nl_organiser_add", { p_owner: o.userId, p_trip: tripId, p_member: memberId, p_user: userId });
  if (error) return failed(error);
  const r = data as ListResult;
  if (r.status === "no_member") return reply(409, { error: "This person hasn't synced yet. Wait for the sync pill to clear, then try again." });
  if (r.status === "owner_member" || r.status === "self") return reply(400, { error: "That's you. Pick someone else, with their own email." });
  if (r.status !== "ok") return reply(403, { error: "Only the trip's owner can change organisers." });
  return reply(200, view(r));
}
