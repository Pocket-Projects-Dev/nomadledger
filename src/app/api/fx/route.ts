import { NextResponse, type NextRequest } from "next/server";
import { fetchRate } from "@/lib/fx/frankfurter";
import { getServerSupabase, requireUser } from "@/lib/supabase/server";

export async function GET(req: NextRequest) {
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const from = (req.nextUrl.searchParams.get("from") ?? "").toUpperCase();
  const to = (req.nextUrl.searchParams.get("to") ?? "").toUpperCase();
  const date = req.nextUrl.searchParams.get("date");
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) {
    return NextResponse.json({ error: "Invalid currency code" }, { status: 400 });
  }
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }
  try {
    const r = await fetchRate(from, to, date);
    return NextResponse.json({ ...r, source: "frankfurter" });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Rate lookup failed" }, { status: 502 });
  }
}
