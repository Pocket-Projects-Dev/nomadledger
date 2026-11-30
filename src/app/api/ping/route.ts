import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Called every two days by the "Keep Supabase awake" GitHub Action. Free Supabase projects pause
 * after about a week with no database activity; this small query counts as activity.
 */
export async function GET() {
  const admin = getAdminSupabase();
  if (!admin) return NextResponse.json({ ok: false, error: "SUPABASE_SECRET_KEY is not set in Vercel" }, { status: 500 });
  const { error } = await admin.from("trips").select("id", { head: true, count: "exact" }).limit(1);
  if (error) return NextResponse.json({ ok: false, error: "Database unreachable" }, { status: 503 });
  return NextResponse.json({ ok: true, at: new Date().toISOString() });
}
