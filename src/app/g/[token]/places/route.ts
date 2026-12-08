import { NextResponse, type NextRequest } from "next/server";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { nearFrom, searchPlaces } from "@/lib/plan/places";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const perLink = new Map<string, number[]>();

/** Place search from a friend's page: only for live trip links, 20 searches a minute per link. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const headers = { "cache-control": "no-store" };
  if (!UUID.test(token)) return NextResponse.json({ error: "Not found" }, { status: 404, headers });
  const now = Date.now();
  const recent = (perLink.get(token) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 20) return NextResponse.json({ error: "Lots of searches in the last minute. Try again shortly." }, { status: 429, headers });
  perLink.set(token, [...recent, now]);
  const admin = getAdminSupabase();
  if (!admin) return NextResponse.json({ error: "Search isn't set up on this app yet." }, { status: 503, headers });
  const { data: trip } = await admin.from("trips").select("id").eq("share_token", token).eq("deleted", false).maybeSingle();
  if (!trip) return NextResponse.json({ error: "This link isn't active any more." }, { status: 404, headers });
  const q = req.nextUrl.searchParams;
  const r = await searchPlaces(q.get("q") ?? "", nearFrom(q.get("lat"), q.get("lng")));
  return NextResponse.json(r.ok ? { results: r.results } : { error: r.error }, { status: r.ok ? 200 : 503, headers });
}
