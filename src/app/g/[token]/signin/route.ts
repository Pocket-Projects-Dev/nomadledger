import { NextResponse, type NextRequest } from "next/server";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { cookieName, deviceLabel, dobHash, dobKeyId, isUuid, sessionKey } from "@/lib/share/keys";
import { parseDob } from "@/lib/share/dob";

export const dynamic = "force-dynamic";

const reply = (status: number, body: Record<string, unknown>) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

const REMEMBER_DAYS = 120;

/**
 * A friend taps their name on the trip link and types their date of birth. The date is turned into
 * a keyed fingerprint here and checked inside the database (nl_guest_signin), which also counts wrong
 * tries. The date itself is never stored or logged. On success the phone gets a sign-in key in a
 * cookie for this trip's pages only.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // JSON only: a cross-site page can't send this without a CORS preflight, which we don't allow.
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply(415, { ok: false, error: "Send JSON." });
  if (!isUuid(token)) return reply(404, { ok: false, error: "This link isn't active any more." });

  const raw = await req.text().catch(() => "");
  if (raw.length > 500) return reply(413, { ok: false, error: "That's too long." });
  let body: { memberId?: unknown; dob?: unknown };
  try { body = JSON.parse(raw) as typeof body; } catch { return reply(400, { ok: false, error: "That didn't look right. Reload the page." }); }
  const memberId = String(body?.memberId ?? "");
  if (!isUuid(memberId)) return reply(400, { ok: false, error: "Tap your name first." });
  const iso = parseDob(String(body?.dob ?? ""));
  if (!iso) return reply(400, { ok: false, error: "Type your date of birth as day, month, year: 12/03/1998." });

  const admin = getAdminSupabase();
  const hash = dobHash(memberId, iso);
  const keyId = dobKeyId();
  if (!admin || !hash || !keyId) return reply(503, { ok: false, error: "Sign-in isn't set up on this app yet." });

  const { data, error } = await admin.rpc("nl_guest_signin", {
    p_token: token, p_member: memberId, p_hash: hash, p_key: keyId, p_device: deviceLabel(req.headers.get("user-agent")),
  });
  if (error) {
    const missing = error.code === "PGRST202" || error.code === "42883" || /could not find the function|does not exist/i.test(error.message);
    return reply(missing ? 409 : 502, { ok: false, error: missing ? "Signing in isn't switched on for this trip yet. Ask the trip owner." : "Couldn't reach the server. Try again in a minute." });
  }
  const r = (data ?? {}) as { status?: string; ver?: number; left?: number; until?: string | null; permanent?: boolean };
  switch (r.status) {
    case "ok": {
      const key = sessionKey(token, memberId, Number(r.ver));
      if (!key) return reply(503, { ok: false, error: "Sign-in isn't set up on this app yet." });
      const res = reply(200, { ok: true, memberId, s: key });
      // Readable by the page (not HttpOnly) so the home-screen icon and "Not you?" work like personal links do.
      res.cookies.set(cookieName(token), `${memberId}.${key}`, {
        path: `/g/${token}`, maxAge: 60 * 60 * 24 * REMEMBER_DAYS, sameSite: "lax", secure: req.nextUrl.protocol === "https:", httpOnly: false,
      });
      return res;
    }
    case "wrong":
      return reply(401, { ok: false, code: "wrong", left: r.left ?? 0, until: r.until ?? null, permanent: !!r.permanent });
    case "locked":
      return reply(429, { ok: false, code: "locked", until: r.until ?? null, permanent: !!r.permanent });
    case "no_dob":
      return reply(409, { ok: false, code: "no_dob" });
    case "reset":
      return reply(409, { ok: false, code: "reset" });
    case "no_member":
      return reply(404, { ok: false, code: "no_member", error: "That name isn't on this trip any more. Reload the page." });
    default:
      return reply(404, { ok: false, code: "no_trip", error: "This link isn't active any more. Ask for a new one." });
  }
}
