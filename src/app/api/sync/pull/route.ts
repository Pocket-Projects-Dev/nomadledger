import { NextResponse, type NextRequest } from "next/server";
import { getServerSupabase, requireUser } from "@/lib/supabase/server";
import { classifyDbError } from "@/lib/sync/classify";
import type { PullResponse } from "@/lib/sync/schema";

export const dynamic = "force-dynamic";

const LIMIT = 500;
const TABLES = ["trips", "members", "expenses", "settlements", "entity_history", "payment_claims", "wallets", "topups", "plan_items", "plan_checks"] as const;
// Added by later migrations (005, 006): an older database simply has none.
const OPTIONAL = new Set(["payment_claims", "wallets", "topups", "plan_items", "plan_checks"]);

export async function GET(req: NextRequest) {
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const since = Math.max(0, Number(req.nextUrl.searchParams.get("since") ?? 0) || 0);

  // RLS limits every query to trips the signed-in owner can see.
  const results = await Promise.all(
    TABLES.map((t) => supabase.from(t).select("*").gt("server_seq", since).order("server_seq", { ascending: true }).limit(LIMIT)),
  );
  results.forEach((r, i) => {
    const missing = r.error && (r.error.code === "42P01" || r.error.code === "PGRST205" || /does not exist|schema cache/i.test(r.error.message));
    if (missing && OPTIONAL.has(TABLES[i])) Object.assign(r, { error: null, data: [] });
  });
  const failed = results.find((r) => r.error);
  if (failed?.error) {
    const v = classifyDbError(failed.error);
    return NextResponse.json({ error: v.message }, { status: v.kind === "reject" ? 500 : 503 });
  }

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
    claims: rows[5],
    wallets: rows[6],
    topups: rows[7],
    planItems: rows[8],
    planChecks: rows[9],
    cursor,
    more: limited.length > 0,
  };
  return NextResponse.json(body);
}
