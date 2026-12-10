import { NextResponse, type NextRequest } from "next/server";
import { getServerSupabase, requireUser } from "@/lib/supabase/server";
import { PushBodySchema } from "@/lib/sync/schema";
import { applyOps, type TripInfo } from "@/lib/sync/apply";
import { getAdminSupabase } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = PushBodySchema.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: "Invalid sync payload" }, { status: 400 });

  const response = await applyOps(parsed.data.ops, {
    async loadTrip(tripId) {
      const { data: trip, error } = await supabase.from("trips").select("base_currency").eq("id", tripId).maybeSingle();
      if (error) return { trip: null, error };
      if (!trip) {
        // Exists but hidden from this account (removed as organiser, or someone else's): refuse
        // rather than wait forever. Not there at all: its trip change hasn't arrived yet.
        const admin = getAdminSupabase();
        if (!admin) return { trip: null, error: null };
        const { data: exists, error: aErr } = await admin.from("trips").select("id").eq("id", tripId).maybeSingle();
        return { trip: null, error: null, noAccess: !aErr && !!exists };
      }
      const [{ data: members, error: mErr }, { data: wallets, error: wErr }] = await Promise.all([
        supabase.from("members").select("id").eq("trip_id", tripId),
        supabase.from("wallets").select("*").eq("trip_id", tripId),
      ]);
      if (mErr) return { trip: null, error: mErr };
      // Before migration 006 there's no wallets table; that just means no cards.
      const noWallets = wErr && (wErr.code === "42P01" || wErr.code === "PGRST205" || /does not exist|schema cache/i.test(wErr.message));
      if (wErr && !noWallets) return { trip: null, error: wErr };
      const info: TripInfo = {
        baseCurrency: trip.base_currency as string,
        memberIds: new Set((members ?? []).map((m) => m.id as string)),
        wallets: new Map((wallets ?? []).map((w) => [w.id as string, { holder: w.holder_member_id as string, kind: (w.kind as string | undefined) ?? "debit" }])),
      };
      return { trip: info, error: null };
    },
    async applyOp(op, entries) {
      const { data, error } = await supabase.rpc("nl_apply_op", { p_op: op, p_entries: entries });
      return { data, error };
    },
    async applyPlanOp(op) {
      const { data, error } = await supabase.rpc("nl_apply_plan_op", { p_op: op });
      return { data, error };
    },
  });
  return NextResponse.json(response);
}
