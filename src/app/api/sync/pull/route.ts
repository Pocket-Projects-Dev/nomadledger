import { NextResponse, type NextRequest } from "next/server";
import { getServerSupabase, requireUserId } from "@/lib/supabase/server";
import type { PullResponse } from "@/lib/sync/schema";

export const dynamic = "force-dynamic";

const LIMIT = 500;
const TABLES = ["trips", "members", "expenses", "settlements", "entity_history"] as const;

export async function GET(req: NextRequest) {
  const supabase = await getServerSupabase();
  if (!(await requireUserId(supabase))) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  const since = Math.max(0, Number(req.nextUrl.searchParams.get("since") ?? 0) || 0);

  // RLS limits every query to trips the signed-in owner can see.
  const results = await Promise.all(
    TABLES.map((t) => supabase.from(t).select("*").gt("server_seq", since).order("server_seq", { ascending: true }).limit(LIMIT)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) return NextResponse.json({ error: failed.error.message }, { status: 500 });

  const rows = results.map((r) => (r.data ?? []) as Record<string, unknown>[]);
  const seqOf = (row: Record<string, unknown>) => Number(row.server_seq);

  // If any table hit the limit, only advance the cursor to the lowest "last row" among those
  // tables, so nothing is skipped. Rows are applied idempotently, so overlap is harmless.
  const limited = rows.filter((r) => r.length === LIMIT);
  let cursor = since;
  if (limited.length > 0) {
    cursor = Math.min(...limited.map((r) => seqOf(r[r.length - 1])));
  } else {
    for (const r of rows) for (const row of r) cursor = Math.max(cursor, seqOf(row));
  }

  const body: PullResponse = {
    trips: rows[0],
    members: rows[1],
    expenses: rows[2],
    settlements: rows[3],
    history: rows[4],
    cursor,
    more: limited.length > 0,
  };
  return NextResponse.json(body);
}
