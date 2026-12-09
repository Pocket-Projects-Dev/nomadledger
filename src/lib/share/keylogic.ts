import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * How a friend's page knows who is looking. Two proofs, both made only by the server with its secret:
 *  - a personal key (16 characters): HMAC of the share token and the person, in the personal links
 *    the owner sends (v9 onwards; still works);
 *  - a sign-in key (22 characters): HMAC of the share token, the person and their sign-in version,
 *    given to a phone after the person types their date of birth (v13). The owner can sign a person
 *    out of every phone by moving the version on.
 * Turning the share link off and on again changes the token, so every key of both kinds changes with it.
 */
let secretSource: () => string = () => process.env.SUPABASE_SECRET_KEY || "";
/** Tests only. */
export const setKeySecretForTests = (s: string) => { secretSource = () => s; };
const secret = () => secretSource();

const hmac = (msg: string) => createHmac("sha256", secret()).update(msg).digest("base64url");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const PERSONAL_KEY_LENGTH = 16;
export const SESSION_KEY_LENGTH = 22;

export function personalKey(token: string, memberId: string): string | null {
  if (!secret()) return null;
  return hmac(`nl-personal:${token.toLowerCase()}:${memberId.toLowerCase()}`).slice(0, PERSONAL_KEY_LENGTH);
}

export function keyMatches(token: string, memberId: string, key: string | null | undefined): boolean {
  const want = personalKey(token, memberId);
  return !!want && !!key && same(key, want);
}

/** The key a phone keeps after its owner types the right date of birth. */
export function sessionKey(token: string, memberId: string, version: number): string | null {
  if (!secret() || !Number.isInteger(version) || version < 1) return null;
  return hmac(`nl-session:${token.toLowerCase()}:${memberId.toLowerCase()}:${version}`).slice(0, SESSION_KEY_LENGTH);
}

export function sessionMatches(token: string, memberId: string, version: number | null | undefined, key: string | null | undefined): boolean {
  if (version == null || !key) return false;
  const want = sessionKey(token, memberId, version);
  return !!want && same(key, want);
}

/**
 * The fingerprint stored instead of a date of birth: an HMAC with the server's secret, so the stored
 * value can't be turned back into a date (there are only ~40,000 possible dates, so a plain hash could)
 * without the secret too. Tied to the person, so two people born the same day look different.
 */
export function dobHash(memberId: string, isoDate: string): string | null {
  if (!secret() || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  return hmac(`nl-dob:v1:${memberId.toLowerCase()}:${isoDate}`);
}

/** Names the secret that made a fingerprint, without revealing it. Changes if the secret changes. */
export function dobKeyId(): string | null {
  return secret() ? hmac("nl-dob-key-id").slice(0, 12) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string | null | undefined): s is string => !!s && UUID.test(s);

export type Proof = { k: string } | { s: string };
/**
 * memberId: who the page is for (null = nobody picked). verified: they proved it (key or sign-in),
 * which private documents, ticks and adds need. Unverified with a memberId = "probably them": the
 * page asks for their date of birth. proof: what to carry in file links and the home-screen icon.
 */
export type Viewer = { memberId: string | null; verified: boolean; fromLink: boolean; proof?: Proof | null };
type Versions = (memberId: string) => number | null | undefined;

/** The member ids a request names (link first, then the phone's cookie), to look up sign-in versions for. */
export function namedMembers(q: { p?: string | null }, cookie: string | null | undefined): string[] {
  const cid = cookie ? cookie.split(".")[0] : null;
  return [...new Set([q.p, cid].filter(isUuid).map((x) => x.toLowerCase()))];
}

function check(token: string, memberId: string, key: string | null | undefined, versions?: Versions): Proof | null {
  if (!key) return null;
  if (key.length === PERSONAL_KEY_LENGTH) return keyMatches(token, memberId, key) ? { k: key } : null;
  if (key.length === SESSION_KEY_LENGTH) return sessionMatches(token, memberId, versions?.(memberId.toLowerCase()), key) ? { s: key } : null;
  return null;
}

/**
 * Who's looking at a friend's page: ?p= with ?k= (personal link) or ?s= (signed-in phone, used by
 * the home-screen icon), else whoever this phone remembers (cookie "id", "id.key" or "id.signin-key").
 */
export function resolveViewer(
  token: string,
  q: { p?: string | null; k?: string | null; s?: string | null },
  cookie: string | null | undefined,
  opts: { ignoreCookie?: boolean; versions?: Versions } = {},
): Viewer {
  const [cid, ckey] = !opts.ignoreCookie && cookie ? cookie.split(".") : [];
  const remembered = isUuid(cid) ? { id: cid, proof: check(token, cid, ckey, opts.versions) } : null;
  if (isUuid(q.p)) {
    // Same person as the phone remembers (with a proof): still verified without one in this link.
    const proof = check(token, q.p, q.k ?? q.s, opts.versions)
      ?? (remembered?.proof && remembered.id.toLowerCase() === q.p.toLowerCase() ? remembered.proof : null);
    return { memberId: q.p, verified: !!proof, fromLink: true, proof };
  }
  if (!remembered) return { memberId: null, verified: false, fromLink: false, proof: null };
  return { memberId: remembered.id, verified: !!remembered.proof, fromLink: false, proof: remembered.proof };
}

/**
 * Can this viewer see this plan item? Documents marked "only these people" need that person to have
 * proved who they are. The trip owner's own key opens everything (it's how the owner's app opens files).
 */
export function canSee(item: { kind: string; assignee_ids?: unknown; assigneeIds?: string[] }, viewer: Viewer, ownerMemberId?: string | null): boolean {
  if (item.kind !== "doc") return true;
  const only = (item.assigneeIds ?? (Array.isArray(item.assignee_ids) ? (item.assignee_ids as unknown[]).map(String) : [])) as string[];
  if (!only.length) return true;
  if (!viewer.verified || !viewer.memberId) return false;
  return only.includes(viewer.memberId) || viewer.memberId === ownerMemberId;
}

/** A short, harmless label for the owner's "last signed in on…" line. Never the full user agent. */
export function deviceLabel(ua: string | null | undefined): string {
  const s = ua ?? "";
  const device = /iPhone/.test(s) ? "iPhone" : /iPad/.test(s) ? "iPad" : /Android/.test(s) ? "Android" : /Macintosh/.test(s) ? "Mac" : /Windows/.test(s) ? "Windows" : "a browser";
  const app = /CriOS|Chrome\//.test(s) && !/Edg\//.test(s) ? "Chrome" : /FxiOS|Firefox\//.test(s) ? "Firefox" : /Edg\//.test(s) ? "Edge" : /Safari\//.test(s) ? "Safari" : "";
  return app && device !== "a browser" ? `${device} · ${app}` : device;
}
