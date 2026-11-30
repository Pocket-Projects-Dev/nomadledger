import { NextResponse } from "next/server";
import { getServerSupabase, requireUser } from "@/lib/supabase/server";
import { REQUIRED_SCHEMA_VERSION } from "@/lib/sync/version";

export const dynamic = "force-dynamic";

/** Lets the app warn you when a database migration hasn't been run yet. */
export async function GET() {
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { data, error } = await supabase.rpc("nl_schema_version");
  if (error) {
    // Before migration 004 the version function doesn't exist; anything else is an outage.
    const missing = error.code === "PGRST202" || error.code === "42883";
    if (!missing) return NextResponse.json({ error: "Database unreachable" }, { status: 503 });
    return NextResponse.json({ schemaVersion: null, required: REQUIRED_SCHEMA_VERSION });
  }
  return NextResponse.json({ schemaVersion: Number(data), required: REQUIRED_SCHEMA_VERSION });
}
