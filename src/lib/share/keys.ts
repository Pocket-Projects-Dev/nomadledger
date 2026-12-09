import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { namedMembers, resolveViewer, type Viewer } from "./keylogic";
// The key logic lives in keylogic.ts so it can be unit-tested; this file keeps it off the client.
export { personalKey, keyMatches, resolveViewer, canSee, sessionKey, dobHash, dobKeyId, deviceLabel, isUuid, type Viewer, type Proof } from "./keylogic";

export const cookieName = (token: string) => `nl_me_${token}`;

/**
 * resolveViewer plus the sign-in versions it needs, read with the server's own client. If migration
 * 013 isn't run yet the lookup fails quietly: personal links still work, sign-ins just don't.
 */
export async function viewerFor(
  admin: SupabaseClient,
  token: string,
  q: { p?: string | null; k?: string | null; s?: string | null },
  cookie: string | null | undefined,
  opts: { ignoreCookie?: boolean } = {},
): Promise<Viewer> {
  const ids = namedMembers(q, opts.ignoreCookie ? null : cookie);
  const versions = new Map<string, number>();
  if (ids.length) {
    const { data } = await admin.from("guest_access").select("member_id, session_ver").in("member_id", ids);
    for (const r of data ?? []) versions.set(String(r.member_id).toLowerCase(), Number(r.session_ver));
  }
  return resolveViewer(token, q, cookie, { ignoreCookie: opts.ignoreCookie, versions: (id) => versions.get(id) ?? null });
}

/** Query string for a proof, for file links and the home-screen icon. */
export const proofQuery = (memberId: string, proof: { k: string } | { s: string } | null | undefined) =>
  proof ? `p=${memberId}&${"k" in proof ? `k=${proof.k}` : `s=${proof.s}`}` : "";
