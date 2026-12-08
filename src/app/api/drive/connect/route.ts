import { NextResponse, type NextRequest } from "next/server";
import { NONCE_COOKIE, authUrl, makeState, newNonce, oauthEnv } from "@/lib/drive/oauth";
import { loadLink, ownerOf } from "@/lib/drive/service";

export const dynamic = "force-dynamic";

const back = (req: NextRequest, tripId: string | null, msg: string) =>
  NextResponse.redirect(new URL(`/?drive=error&msg=${encodeURIComponent(msg)}${tripId ? `#/trip/${tripId}/docs` : ""}`, req.nextUrl.origin));

/** Owner taps Connect (or Reconnect): off to Google's consent screen. */
export async function GET(req: NextRequest) {
  const tripId = req.nextUrl.searchParams.get("trip");
  const env = oauthEnv();
  if (!env) return back(req, tripId, "Drive isn't set up yet: add GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in Vercel.");
  const r = await ownerOf(tripId);
  if (!r.ok) return back(req, r.status === 400 ? null : tripId, r.status === 401 ? "Sign in to the app first, then connect Drive." : r.error);
  let hint: string | null = null;
  try { hint = (await loadLink(r.owner)).link?.account_email ?? null; } catch { /* just no hint */ }

  const nonce = newNonce();
  const res = NextResponse.redirect(authUrl(env, req.nextUrl.origin, makeState(r.owner.tripId, nonce), hint));
  // Lax, not Strict: the cookie must come back on Google's redirect to /api/drive/callback.
  res.cookies.set(NONCE_COOKIE, nonce, { httpOnly: true, secure: req.nextUrl.protocol === "https:", sameSite: "lax", path: "/api/drive", maxAge: 600 });
  res.headers.set("cache-control", "no-store");
  return res;
}
