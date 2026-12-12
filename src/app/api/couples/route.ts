import type { NextRequest } from "next/server";
import { isUuid } from "@/lib/share/keys";
import { cleanChange, cleanSpace, type Couple } from "@/lib/couples";
import { NEED_016, missingFn, ownerContext, reply } from "@/lib/server/owner";

export const dynamic = "force-dynamic";

/**
 * Couples (v17, migration 016) for a signed-in account: the owner or an organiser.
 * GET ?trip= → { enabled, couples (only for those who can pair people), space (your own couple's, or null) }.
 * POST {trip, action: "pair", a, b} | {trip, action: "unpair", couple} | {trip, action: "change", change}.
 * Your own space is reached as your person on the trip, so the owner can't read other couples' spaces.
 */
const cleanCouples = (v: unknown): Couple[] =>
  Array.isArray(v) ? v.flatMap((c) => (c && typeof c.id === "string" && Array.isArray(c.members) ? [{ id: c.id, members: c.members.filter((m: unknown): m is string => typeof m === "string") }] : [])) : [];

export async function GET(req: NextRequest) {
  const trip = req.nextUrl.searchParams.get("trip") ?? "";
  if (!isUuid(trip)) return reply(400, { error: "Bad trip" });
  const o = await ownerContext();
  if ("error" in o) return o.error;
  const list = await o.admin.rpc("nl_couples_list", { p_user: o.userId, p_trip: trip });
  if (list.error) return missingFn(list.error) ? reply(200, { enabled: false }) : reply(502, { error: "Couldn't reach the server. Try again." });
  const l = list.data as { status?: string; couples?: unknown } | null;
  if (l?.status !== "ok") return reply(404, { error: "That trip isn't yours, or it hasn't synced yet." });
  const me = await o.admin.rpc("nl_account_member", { p_user: o.userId, p_trip: trip });
  let space = null;
  if (!me.error && typeof me.data === "string") {
    const s = await o.admin.rpc("nl_couple_space", { p_trip: trip, p_member: me.data });
    if (!s.error) space = cleanSpace(s.data);
  }
  return reply(200, { enabled: true, couples: cleanCouples(l.couples), space });
}

export async function POST(req: NextRequest) {
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply(415, { error: "Send JSON." });
  const raw = await req.text().catch(() => "");
  if (raw.length > 60_000) return reply(413, { error: "That's too long." });
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return reply(400, { error: "That didn't look right." }); }
  const trip = String(body?.trip ?? "");
  if (!isUuid(trip)) return reply(400, { error: "Bad trip" });
  const o = await ownerContext();
  if ("error" in o) return o.error;

  if (body.action === "pair" || body.action === "unpair") {
    const a = typeof body.a === "string" ? body.a : "", b = typeof body.b === "string" ? body.b : "", couple = typeof body.couple === "string" ? body.couple : "";
    const call = body.action === "pair"
      ? (isUuid(a) && isUuid(b) ? o.admin.rpc("nl_couple_pair", { p_user: o.userId, p_trip: trip, p_a: a, p_b: b }) : null)
      : (isUuid(couple) ? o.admin.rpc("nl_couple_unpair", { p_user: o.userId, p_trip: trip, p_couple: couple }) : null);
    if (!call) return reply(400, { error: "That didn't look right." });
    const { data, error } = await call;
    if (error) return reply(missingFn(error) ? 409 : 502, { error: missingFn(error) ? NEED_016 : "Couldn't reach the server. Try again." });
    const r = data as { status?: string; couples?: unknown } | null;
    if (r?.status === "taken") return reply(409, { error: "One of them is already in a couple. Remove that couple first." });
    if (r?.status === "no_member") return reply(409, { error: "Both people need to be on the trip and synced. Wait for the sync pill, then try again." });
    if (r?.status === "bad_input") return reply(400, { error: "Pick two different people." });
    if (r?.status !== "ok") return reply(403, { error: "Only the trip's owner or an organiser can pair people." });
    return reply(200, { couples: cleanCouples(r.couples) });
  }

  if (body.action === "change") {
    const change = cleanChange(body.change);
    if (!change) return reply(400, { error: "That didn't look right." });
    const me = await o.admin.rpc("nl_account_member", { p_user: o.userId, p_trip: trip });
    if (me.error) return reply(missingFn(me.error) ? 409 : 502, { error: missingFn(me.error) ? NEED_016 : "Couldn't reach the server. Try again." });
    if (typeof me.data !== "string") return reply(404, { error: "That trip isn't yours, or it hasn't synced yet." });
    const { data, error } = await o.admin.rpc("nl_couple_change", { p_trip: trip, p_member: me.data, p_change: change });
    if (error) return reply(missingFn(error) ? 409 : 502, { error: missingFn(error) ? NEED_016 : "Couldn't save that. Try again." });
    const space = cleanSpace(data);
    if (!space) return reply(404, { error: "You're not in a couple on this trip." });
    return reply(200, { space });
  }
  return reply(400, { error: "That didn't look right." });
}
