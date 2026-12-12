import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServerSupabase, requireUser } from "@/lib/supabase/server";
import { getAdminSupabase } from "@/lib/supabase/admin";

/** JSON reply that's never cached. */
export const reply = (status: number, body: Record<string, unknown>) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** "Run migration 014 first" rather than a vague error when a v14 function isn't there yet. */
export const missingFn = (e: { code?: string; message: string }) =>
  e.code === "PGRST202" || e.code === "42883" || e.code === "42P01" || e.code === "PGRST205" || /could not find the function|does not exist|schema cache/i.test(e.message);
export const NEED_014 = "Run database/migrations/014_friends_v14.sql in Supabase first.";
export const NEED_016 = "Couples need database/migrations/016_couples.sql. Run it in Supabase first.";
export const NEED_015 = "Organisers need database/migrations/015_organisers.sql. Run it in Supabase first.";

/**
 * The signed-in owner and the server's client. Database functions check the trip is theirs
 * (p_owner), so the secret-key client is only ever used with the verified user id.
 */
export async function ownerContext(): Promise<{ userId: string; admin: SupabaseClient } | { error: NextResponse }> {
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return { error: reply(auth.status, { error: auth.error }) };
  const admin = getAdminSupabase();
  if (!admin) return { error: reply(503, { error: "Add SUPABASE_SECRET_KEY in Vercel first." }) };
  return { userId: auth.userId, admin };
}

/** Just the signed-in user (no secret key needed). */
export async function signedIn(): Promise<{ userId: string } | { error: NextResponse }> {
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return { error: reply(auth.status, { error: auth.error }) };
  return { userId: auth.userId };
}
