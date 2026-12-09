import "server-only";
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { cookieName, isUuid, viewerFor } from "./keys";

/**
 * A friend's request from their page: the share token must look right and the person must have
 * proved who they are (date-of-birth sign-in cookie or key, or their personal link's key).
 */
export async function verifiedFriend(req: NextRequest, token: string, q: { p: unknown; k?: unknown; s?: unknown }):
  Promise<{ ok: true; admin: SupabaseClient; memberId: string } | { ok: false; status: number; error: string; code?: string }> {
  if (!isUuid(token)) return { ok: false, status: 404, error: "This link isn't active any more." };
  const memberId = typeof q.p === "string" ? q.p : "";
  if (!isUuid(memberId)) return { ok: false, status: 400, error: "Pick who you are first." };
  const admin = getAdminSupabase();
  if (!admin) return { ok: false, status: 503, error: "Sharing isn't set up on this app yet." };
  const str = (v: unknown) => (typeof v === "string" && v.length <= 40 ? v : null);
  const viewer = await viewerFor(admin, token, { p: memberId, k: str(q.k), s: str(q.s) }, req.cookies.get(cookieName(token))?.value);
  if (!viewer.verified || viewer.memberId?.toLowerCase() !== memberId.toLowerCase()) {
    return { ok: false, status: 403, code: "signin", error: "Sign in again: tap your name at the top and type your date of birth." };
  }
  return { ok: true, admin, memberId };
}
