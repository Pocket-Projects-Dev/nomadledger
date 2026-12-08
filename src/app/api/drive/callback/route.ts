import { NextResponse, type NextRequest } from "next/server";
import { encryptToken } from "@/lib/drive/crypto";
import { GoogleAuthError, NONCE_COOKIE, exchangeCode, oauthEnv, readState } from "@/lib/drive/oauth";
import { driveApi } from "@/lib/drive/api";
import { ensureTree, explain, loadLink, ownerOf, setLink, type LinkRow } from "@/lib/drive/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Google sends the owner back here. Saves the (encrypted) permission and makes the folders. */
export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const params = req.nextUrl.searchParams;
  const state = readState(params.get("state"), req.cookies.get(NONCE_COOKIE)?.value);
  const tripId = state?.tripId ?? null;
  const go = (query: string) => {
    const res = NextResponse.redirect(new URL(`/?${query}${tripId ? `#/trip/${tripId}/docs` : ""}`, origin));
    res.cookies.set(NONCE_COOKIE, "", { httpOnly: true, secure: req.nextUrl.protocol === "https:", sameSite: "lax", path: "/api/drive", maxAge: 0 });
    res.headers.set("cache-control", "no-store");
    return res;
  };
  const fail = (msg: string) => go(`drive=error&msg=${encodeURIComponent(msg)}`);

  if (!state) return fail("That Drive sign-in expired or didn't come from this phone. Tap Connect again.");
  if (params.get("error")) return fail(params.get("error") === "access_denied" ? "Drive wasn't connected: you cancelled on Google's screen." : `Google said: ${params.get("error")}`);
  const code = params.get("code");
  const env = oauthEnv();
  if (!code || !env) return fail("Drive isn't set up on the server.");
  const r = await ownerOf(state.tripId);
  if (!r.ok) return fail(r.status === 401 ? "Sign in to the app first, then connect Drive." : r.error);
  const o = r.owner;

  try {
    const { refreshToken, accessToken, email } = await exchangeCode(env, origin, code);
    const { needsMigration } = await loadLink(o);
    if (needsMigration) return fail("Run database/migrations/012_drive_sync.sql in Supabase first.");
    // Upsert only these columns: a reconnect keeps the folder ids, so nothing is duplicated.
    const { error } = await o.admin.from("drive_links").upsert(
      { trip_id: o.tripId, owner_id: o.userId, account_email: email, refresh_token_enc: encryptToken(refreshToken), last_error: null, sync_lock_until: null },
      { onConflict: "trip_id" },
    );
    if (error) return fail(`Couldn't save the connection: ${error.message}`);
    const { link } = await loadLink(o);
    try {
      const { data: members } = await o.supabase.from("members").select("id, display_name, is_owner").eq("trip_id", o.tripId).eq("deleted", false);
      await ensureTree(o, driveApi(accessToken), link as LinkRow, (members ?? []).map((m) => ({ id: String(m.id), displayName: String(m.display_name), isOwner: !!m.is_owner })));
    } catch (e) {
      // Connected anyway; the next sync makes the folders. Show why it couldn't now.
      await setLink(o, { last_error: explain(e).error.slice(0, 500) });
      return go(`drive=error&msg=${encodeURIComponent(`Connected, but the folders couldn't be made: ${explain(e).error}`)}`);
    }
    return go("drive=connected");
  } catch (e) {
    return fail(e instanceof GoogleAuthError ? e.message : `Connecting Drive failed: ${explain(e).error}`);
  }
}
