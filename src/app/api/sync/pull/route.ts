import { NextResponse, type NextRequest } from "next/server";
import { getServerSupabase, requireUser } from "@/lib/supabase/server";
import { classifyDbError } from "@/lib/sync/classify";
import { decodeCursors, nextTripCursors } from "@/lib/sync/cursors";
import type { OrganiserRow, PullResponse } from "@/lib/sync/schema";

export const dynamic = "force-dynamic";

const LIMIT = 500;
const TABLES = ["trips", "members", "expenses", "settlements", "entity_history", "payment_claims", "wallets", "topups", "plan_items", "plan_checks"] as const;
// Added by later migrations (005, 006): an older database simply has none.
const OPTIONAL = new Set(["payment_claims", "wallets", "topups", "plan_items", "plan_checks"]);

/** nl_pull isn't there: the database is on schema 14 (015 not run). */
const missingPull = (e: { code?: string; message: string }) =>
  e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist|schema cache/i.test(e.message);

type Rows = Record<string, unknown>[];
type NlPull = {
  visible: string[]; trips: Rows; members: Rows; expenses: Rows; settlements: Rows; history: Rows; claims: Rows;
  wallets: Rows; topups: Rows; planItems: Rows; planChecks: Rows; organisers: OrganiserRow[]; limit: number;
};

export async function GET(req: NextRequest) {
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const since = Math.max(0, Number(req.nextUrl.searchParams.get("since") ?? 0) || 0);

  // v15: the phone sends one cursor per trip (?c=). With migration 015 the database answers from one
  // snapshot, per trip. Without it, fall through to the v14 pull below, unchanged.
  if (req.nextUrl.searchParams.has("c")) {
    const prev = decodeCursors(req.nextUrl.searchParams.get("c"));
    const { data, error } = await supabase.rpc("nl_pull", { p_cursors: prev, p_limit: LIMIT });
    if (error && !missingPull(error)) {
      const v = classifyDbError(error);
      return NextResponse.json({ error: v.message }, { status: v.kind === "reject" ? 500 : 503 });
    }
    if (!error && data) {
      const d = data as NlPull;
      const tables = [d.trips, d.members, d.expenses, d.settlements, d.history, d.claims, d.wallets, d.topups, d.planItems, d.planChecks];
      const { cursors, more } = nextTripCursors(prev, d.visible ?? [], tables, Number(d.limit) || LIMIT);
      const body: PullResponse = {
        trips: d.trips, members: d.members, expenses: d.expenses, settlements: d.settlements, history: d.history,
        claims: d.claims, wallets: d.wallets, topups: d.topups, planItems: d.planItems, planChecks: d.planChecks,
        cursor: since, more, tripCursors: cursors, visible: d.visible ?? [], organisers: d.organisers ?? [],
      };
      return NextResponse.json(body);
    }
  }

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
