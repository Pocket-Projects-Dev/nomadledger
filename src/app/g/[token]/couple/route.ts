import { NextResponse, type NextRequest } from "next/server";
import { verifiedFriend } from "@/lib/share/guestAuth";
import { cleanChange, cleanSpace } from "@/lib/couples";

export const dynamic = "force-dynamic";

const reply = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const missing = (e: { code?: string; message: string }) => e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist/i.test(e.message);

/**
 * A friend's own couple space (v17, migration 016). They must have signed in with their date of
 * birth (or use their personal link). Only their own couple's items are ever read or changed.
 */
async function tripFor(admin: import("@supabase/supabase-js").SupabaseClient, token: string) {
  const { data, error } = await admin.rpc("nl_trip_by_token", { p_token: token });
  return { trip: typeof data === "string" ? data : null, error };
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const q = req.nextUrl.searchParams;
  const f = await verifiedFriend(req, token, { p: q.get("p"), k: q.get("k") ?? undefined, s: q.get("s") ?? undefined });
  if (!f.ok) return reply(f.status, { error: f.error, code: f.code });
  const { trip, error } = await tripFor(f.admin, token);
  if (error) return missing(error) ? reply(200, { enabled: false }) : reply(502, { error: "Couldn't reach the server. Try again in a minute." });
  if (!trip) return reply(404, { error: "This link isn't active any more." });
  const s = await f.admin.rpc("nl_couple_space", { p_trip: trip, p_member: f.memberId });
  if (s.error) return reply(502, { error: "Couldn't reach the server. Try again in a minute." });
  return reply(200, { enabled: true, space: cleanSpace(s.data) });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply(415, { error: "Send JSON." });
  const raw = await req.text().catch(() => "");
  if (raw.length > 60_000) return reply(413, { error: "That's too long." });
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return reply(400, { error: "That didn't look right. Reload the page." }); }
  const change = cleanChange(body?.change);
  if (!change) return reply(400, { error: "That didn't look right. Reload the page." });
  const f = await verifiedFriend(req, token, { p: body.memberId, k: body.k, s: body.s });
  if (!f.ok) return reply(f.status, { error: f.error, code: f.code });
  const { trip, error } = await tripFor(f.admin, token);
  if (error) return reply(missing(error) ? 409 : 502, { error: missing(error) ? "The trip owner needs to update the app first." : "Couldn't reach the server. Try again in a minute." });
  if (!trip) return reply(404, { error: "This link isn't active any more." });
  const { data, error: cErr } = await f.admin.rpc("nl_couple_change", { p_trip: trip, p_member: f.memberId, p_change: change });
  if (cErr) return reply(502, { error: "Couldn't save that. Try again." });
  const space = cleanSpace(data);
  if (!space) return reply(404, { error: "You're not in a couple on this trip." });
  return reply(200, { space });
}
