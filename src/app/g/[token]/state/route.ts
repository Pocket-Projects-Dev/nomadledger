import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Live refresh for friends' pages: one number that changes whenever anything in the trip does
 * (an expense, a payment, a tick). The page asks every few seconds and reloads its data when it moves.
 * Reveals nothing about the trip itself.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const headers = { "cache-control": "no-store" };
  if (!UUID.test(token)) return NextResponse.json({ stamp: null }, { status: 404, headers });
  const admin = getAdminSupabase();
  if (!admin) return NextResponse.json({ stamp: null }, { status: 503, headers });
  const { data, error } = await admin.rpc("nl_trip_stamp", { p_token: token });
  if (error) return NextResponse.json({ stamp: null }, { status: 503, headers });
  return NextResponse.json({ stamp: String(data ?? 0) }, { headers });
}
