import { NextResponse, type NextRequest } from "next/server";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { planCheckId } from "@/lib/plan/ids";
import { cookieName, viewerFor } from "@/lib/share/keys";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = new Set(["pack", "place", "idea"]);

const reply = (status: number, body: Record<string, unknown>) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/**
 * A friend ticks something off or adds a place, idea or thing to pack, from their page.
 * The person must have proved who they are (date of birth, or their own link's key). Everything is
 * checked again inside the database (nl_guest_plan): the trip comes from the share link, the person
 * must be on the trip, and the item must belong to it.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // JSON only: a cross-site page can't send this without a CORS preflight, which we don't allow.
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply(415, { ok: false, error: "Send JSON." });
  if (!UUID.test(token)) return reply(404, { ok: false, error: "This link isn't active any more." });

  const raw = await req.text().catch(() => "");
  if (raw.length > 4000) return reply(413, { ok: false, error: "That's too long." });
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return reply(400, { ok: false, error: "That didn't look right. Reload the page." }); }
  if (!body || typeof body !== "object") return reply(400, { ok: false, error: "That didn't look right. Reload the page." });

  const memberId = String(body.memberId ?? "");
  if (!UUID.test(memberId)) return reply(400, { ok: false, error: "Pick who you are first." });

  let action: Record<string, unknown>;
  if (body.action === "vote") {
    // A 👍 on an idea: its own server function (nl_guest_vote, migration 014); nl_guest_plan is unchanged.
    const itemId = String(body.itemId ?? "");
    if (!UUID.test(itemId) || typeof body.vote !== "boolean") return reply(400, { ok: false, error: "That didn't look right. Reload the page." });
    action = { action: "vote", memberId, itemId, vote: body.vote };
  } else if (body.action === "check") {
    const itemId = String(body.itemId ?? "");
    if (!UUID.test(itemId) || typeof body.checked !== "boolean") return reply(400, { ok: false, error: "That didn't look right. Reload the page." });
    action = { action: "check", memberId, itemId, checked: body.checked, checkId: planCheckId(itemId, memberId) };
  } else if (body.action === "add") {
    const kind = String(body.kind ?? "");
    const title = String(body.title ?? "").trim();
    const parentId = body.parentId == null || body.parentId === "" ? null : String(body.parentId);
    const area = body.area == null ? null : String(body.area).trim().slice(0, 60) || null;
    if (!KINDS.has(kind)) return reply(400, { ok: false, error: "You can add places, ideas and things to pack." });
    if (title.length < 1 || title.length > 120) return reply(400, { ok: false, error: "Give it a short name (up to 120 characters)." });
    if (parentId !== null && !UUID.test(parentId)) return reply(400, { ok: false, error: "That didn't look right. Reload the page." });
    const id = body.id == null || body.id === "" ? null : String(body.id);
    if (id !== null && !UUID.test(id)) return reply(400, { ok: false, error: "That didn't look right. Reload the page." });
    // With an id, a phone that queued this offline can safely send it again.
    const lat = typeof body.lat === "number" ? body.lat : null;
    const lng = typeof body.lng === "number" ? body.lng : null;
    const pin = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : {};
    action = { action: "add", memberId, kind, title, parentId, area, ...(id ? { id } : {}), ...pin };
  } else {
    return reply(400, { ok: false, error: "That didn't look right. Reload the page." });
  }

  const admin = getAdminSupabase();
  if (!admin) return reply(503, { ok: false, error: "Sharing isn't set up on this app yet." });
  const str = (v: unknown) => (typeof v === "string" && v.length <= 40 ? v : null);
  const viewer = await viewerFor(admin, token, { p: memberId, k: str(body.k), s: str(body.s) }, req.cookies.get(cookieName(token))?.value);
  if (!viewer.verified) return reply(403, { ok: false, code: "signin", error: "Sign in again: tap your name at the top and type your date of birth." });
  if (action.action === "vote") {
    const { data, error } = await admin.rpc("nl_guest_vote", { p_token: token, p_member: memberId, p_item: action.itemId, p_vote: action.vote });
    if (error) {
      const missing = error.code === "PGRST202" || error.code === "42883" || /could not find the function|does not exist/i.test(error.message);
      return reply(missing ? 409 : 502, { ok: false, error: missing ? "The trip owner needs to update the app before you can vote here." : "Couldn't reach the server. Try again in a minute." });
    }
    const res = data as { status?: string; error?: string; votes?: unknown } | null;
    if (res?.status !== "applied") return reply(409, { ok: false, error: res?.error ?? "Couldn't save that." });
    return reply(200, { ok: true, votes: Array.isArray(res.votes) ? res.votes : [] });
  }
  const { data, error } = await admin.rpc("nl_guest_plan", { p_token: token, p_action: action });
  if (error) {
    const missing = error.code === "PGRST202" || error.code === "42883" || /could not find the function|does not exist/i.test(error.message);
    return reply(missing ? 409 : 502, { ok: false, error: missing ? "The trip owner needs to update the app before you can tick things here." : "Couldn't reach the server. Try again in a minute." });
  }
  const res = data as { status?: string; error?: string; row?: Record<string, unknown> } | null;
  if (res?.status !== "applied") return reply(409, { ok: false, error: res?.error ?? "Couldn't save that." });
  return reply(200, { ok: true, row: res.row ?? null });
}
