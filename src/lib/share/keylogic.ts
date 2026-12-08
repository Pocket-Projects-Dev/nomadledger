import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Personal links carry a short key: an HMAC of the share token and the person, made with the
 * server's secret. Anyone can pick a name on the group link to see balances, but only the
 * person's own link (with the key) opens documents meant just for them.
 * Turning the share link off and on again changes the token, so every key changes with it.
 */
let secretSource: () => string = () => process.env.SUPABASE_SECRET_KEY || "";
/** Tests only. */
export const setKeySecretForTests = (s: string) => { secretSource = () => s; };
const secret = () => secretSource();

export function personalKey(token: string, memberId: string): string | null {
  if (!secret()) return null;
  return createHmac("sha256", secret()).update(`nl-personal:${token.toLowerCase()}:${memberId.toLowerCase()}`).digest("base64url").slice(0, 16);
}

export function keyMatches(token: string, memberId: string, key: string | null | undefined): boolean {
  const want = personalKey(token, memberId);
  if (!want || !key || key.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(key), Buffer.from(want));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Viewer = { memberId: string | null; verified: boolean; fromLink: boolean };

/**
 * Who's looking at a friend's page: ?p= (and ?k=) in the link, else whoever last opened their
 * link on this phone (cookie "id" or "id.key"). verified = they hold that person's own key.
 */
export function resolveViewer(token: string, q: { p?: string | null; k?: string | null }, cookie: string | null | undefined, ignoreCookie = false): Viewer {
  const [cid, ckey] = !ignoreCookie && cookie ? cookie.split(".") : [];
  const remembered = cid && UUID.test(cid) ? { id: cid, verified: keyMatches(token, cid, ckey) } : null;
  if (q.p && UUID.test(q.p)) {
    // Same person as the phone remembers (with their key): still verified without ?k= in this link.
    const verified = keyMatches(token, q.p, q.k) || (!!remembered?.verified && remembered.id.toLowerCase() === q.p.toLowerCase());
    return { memberId: q.p, verified, fromLink: true };
  }
  if (!remembered) return { memberId: null, verified: false, fromLink: false };
  return { memberId: remembered.id, verified: remembered.verified, fromLink: false };
}

/**
 * Can this viewer see this plan item? Documents marked "only these people" need that person's own
 * key. The trip owner's own key opens everything (it's how the owner's app opens files).
 */
export function canSee(item: { kind: string; assignee_ids?: unknown; assigneeIds?: string[] }, viewer: Viewer, ownerMemberId?: string | null): boolean {
  if (item.kind !== "doc") return true;
  const only = (item.assigneeIds ?? (Array.isArray(item.assignee_ids) ? (item.assignee_ids as unknown[]).map(String) : [])) as string[];
  if (!only.length) return true;
  if (!viewer.verified || !viewer.memberId) return false;
  return only.includes(viewer.memberId) || viewer.memberId === ownerMemberId;
}
