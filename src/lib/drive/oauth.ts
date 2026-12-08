import { randomBytes } from "node:crypto";
import { sign, signatureMatches } from "./crypto.ts";

/**
 * Google sign-in for Drive sync, as the trip owner, with plain fetch (no Google library).
 * drive.readonly: read the trip folder, including files friends drop into their own folders.
 * drive.file: create and update only the folders and files this app made.
 */
export const DRIVE_READ = "https://www.googleapis.com/auth/drive.readonly";
export const DRIVE_FILE = "https://www.googleapis.com/auth/drive.file";
export const SCOPES = ["openid", "email", DRIVE_READ, DRIVE_FILE];

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const STATE_TTL_MS = 10 * 60 * 1000;
export const NONCE_COOKIE = "nl_drive_nonce";

export type OAuthEnv = { clientId: string; clientSecret: string };
type Fetch = typeof fetch;

/** Both Google values set in Vercel, plus the Supabase secret (it encrypts the token). */
export function oauthEnv(env: Record<string, string | undefined> = process.env): OAuthEnv | null {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret || !env.SUPABASE_SECRET_KEY) return null;
  return { clientId, clientSecret };
}

export const redirectUri = (origin: string) => `${origin.replace(/\/+$/, "")}/api/drive/callback`;
export const newNonce = () => randomBytes(18).toString("base64url");

/** state = base64url({t: tripId, n: nonce, e: expiry}).HMAC — the nonce is also in an httpOnly cookie. */
export function makeState(tripId: string, nonce: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ t: tripId, n: nonce, e: now + STATE_TTL_MS })).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function readState(state: string | null | undefined, cookieNonce: string | null | undefined, now = Date.now()): { tripId: string } | null {
  if (!state || !cookieNonce) return null;
  const [body, sig] = state.split(".");
  if (!body || !sig || !signatureMatches(body, sig)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { t?: unknown; n?: unknown; e?: unknown };
    if (typeof p.t !== "string" || typeof p.n !== "string" || typeof p.e !== "number") return null;
    if (p.e < now || p.n !== cookieNonce) return null;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.t)) return null;
    return { tripId: p.t };
  } catch {
    return null;
  }
}

export function authUrl(env: OAuthEnv, origin: string, state: string, loginHint?: string | null): string {
  const q = new URLSearchParams({
    client_id: env.clientId,
    redirect_uri: redirectUri(origin),
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  if (loginHint) q.set("login_hint", loginHint);
  return `${AUTH_URL}?${q.toString()}`;
}

/** A Google error we can explain. kind "reconnect" = the saved permission is gone (revoked, expired, password change). */
export class GoogleAuthError extends Error {
  readonly kind: "reconnect" | "scopes" | "config" | "other";
  constructor(message: string, kind: "reconnect" | "scopes" | "config" | "other") { super(message); this.kind = kind; }
}

type TokenResponse = { access_token?: string; refresh_token?: string; id_token?: string; scope?: string; error?: string; error_description?: string };

async function tokenCall(body: Record<string, string>, f: Fetch): Promise<TokenResponse> {
  const res = await f(TOKEN_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString(), cache: "no-store" });
  let json: TokenResponse = {};
  try { json = (await res.json()) as TokenResponse; } catch { /* not JSON */ }
  if (res.ok && json.access_token) return json;
  if (json.error === "invalid_grant") throw new GoogleAuthError("Google no longer accepts the saved Drive permission. Reconnect Drive.", "reconnect");
  if (json.error === "invalid_client" || json.error === "unauthorized_client" || json.error === "redirect_uri_mismatch") {
    throw new GoogleAuthError(`Google rejected the app's setup (${json.error}). Check GOOGLE_OAUTH_CLIENT_ID / SECRET in Vercel and the redirect address in Google Cloud.`, "config");
  }
  throw new GoogleAuthError(`Google sign-in failed (${json.error ?? res.status}).`, "other");
}

/** The email in the id_token. It came straight from Google over TLS in the code exchange, so no signature check is needed. */
export function emailFromIdToken(idToken: string | undefined): string | null {
  const part = idToken?.split(".")[1];
  if (!part) return null;
  try {
    const p = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { email?: unknown };
    return typeof p.email === "string" ? p.email.slice(0, 320) : null;
  } catch {
    return null;
  }
}

/** Google's consent screen lets people untick boxes. Both Drive permissions are needed. */
export function hasDriveScopes(scope: string | undefined): boolean {
  const got = new Set((scope ?? "").split(/\s+/));
  return got.has(DRIVE_READ) && got.has(DRIVE_FILE);
}

export async function exchangeCode(env: OAuthEnv, origin: string, code: string, f: Fetch = fetch): Promise<{ refreshToken: string; accessToken: string; email: string | null }> {
  const json = await tokenCall({ code, client_id: env.clientId, client_secret: env.clientSecret, redirect_uri: redirectUri(origin), grant_type: "authorization_code" }, f);
  if (!hasDriveScopes(json.scope)) {
    throw new GoogleAuthError("Both Drive boxes need to be ticked on Google's screen. Connect again and leave them ticked.", "scopes");
  }
  if (!json.refresh_token) throw new GoogleAuthError("Google didn't give a lasting permission. Connect again.", "other");
  return { refreshToken: json.refresh_token, accessToken: json.access_token!, email: emailFromIdToken(json.id_token) };
}

/** A short-lived access token from the saved refresh token. Google rarely sends a new refresh token; pass it on if it does. */
export async function refreshAccess(env: OAuthEnv, refreshToken: string, f: Fetch = fetch): Promise<{ accessToken: string; newRefreshToken: string | null }> {
  const json = await tokenCall({ refresh_token: refreshToken, client_id: env.clientId, client_secret: env.clientSecret, grant_type: "refresh_token" }, f);
  return { accessToken: json.access_token!, newRefreshToken: json.refresh_token && json.refresh_token !== refreshToken ? json.refresh_token : null };
}

/** Best effort: an already-revoked token is fine. */
export async function revokeToken(token: string, f: Fetch = fetch): Promise<boolean> {
  try {
    const res = await f(REVOKE_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }).toString(), cache: "no-store" });
    return res.ok || res.status === 400;
  } catch {
    return false;
  }
}
