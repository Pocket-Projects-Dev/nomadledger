import { NextResponse, type NextRequest } from "next/server";
import { getServerSupabase, requireUser } from "@/lib/supabase/server";
import { nearFrom, searchPlaces } from "@/lib/plan/places";

export const dynamic = "force-dynamic";

/** Place search for the trip owner (signed in). */
export async function GET(req: NextRequest) {
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const q = req.nextUrl.searchParams;
  const r = await searchPlaces(q.get("q") ?? "", nearFrom(q.get("lat"), q.get("lng")));
  return NextResponse.json(r.ok ? { results: r.results } : { error: r.error }, { status: r.ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
