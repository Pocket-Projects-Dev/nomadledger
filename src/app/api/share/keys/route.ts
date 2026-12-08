import { NextResponse, type NextRequest } from "next/server";
import { getServerSupabase, requireUser } from "@/lib/supabase/server";
import { personalKey } from "@/lib/share/keys";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The trip owner's app asks for each person's link key. Only for trips you own (row level security). */
export async function GET(req: NextRequest) {
  const tripId = req.nextUrl.searchParams.get("trip") ?? "";
  if (!UUID.test(tripId)) return NextResponse.json({ error: "Bad trip" }, { status: 400 });
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { data: trip, error } = await supabase.from("trips").select("share_token").eq("id", tripId).maybeSingle();
  if (error) return NextResponse.json({ error: "Couldn't check the trip" }, { status: 503 });
  if (!trip?.share_token) return NextResponse.json({ error: "No share link" }, { status: 404 });
  const { data: members, error: mErr } = await supabase.from("members").select("id").eq("trip_id", tripId);
  if (mErr) return NextResponse.json({ error: "Couldn't check the trip" }, { status: 503 });
  const token = String(trip.share_token);
  const keys: Record<string, string> = {};
  for (const m of members ?? []) {
    const k = personalKey(token, String(m.id));
    if (!k) return NextResponse.json({ error: "Personal links aren't set up on this server" }, { status: 503 });
    keys[String(m.id)] = k;
  }
  return NextResponse.json({ token, keys }, { headers: { "cache-control": "no-store" } });
}
