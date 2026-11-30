import { NextResponse, type NextRequest } from "next/server";
import { getServerSupabase, requireUserId } from "@/lib/supabase/server";
import { PushBodySchema, type Op, type OpResult } from "@/lib/sync/schema";
import { computeExpense, computeSettlement } from "@/lib/sync/compute";
import type { SplitSpec } from "@/lib/ledger/split";

export const dynamic = "force-dynamic";

type TripInfo = { baseCurrency: string; memberIds: Set<string> };

export async function POST(req: NextRequest) {
  const supabase = await getServerSupabase();
  const userId = await requireUserId(supabase);
  if (!userId) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = PushBodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid sync payload", detail: parsed.error.issues.slice(0, 5) }, { status: 400 });
  }

  const tripCache = new Map<string, TripInfo | null>();
  const loadTrip = async (tripId: string): Promise<TripInfo | null> => {
    if (tripCache.has(tripId)) return tripCache.get(tripId)!;
    const { data: trip } = await supabase.from("trips").select("base_currency").eq("id", tripId).maybeSingle();
    if (!trip) {
      tripCache.set(tripId, null);
      return null;
    }
    const { data: members } = await supabase.from("members").select("id").eq("trip_id", tripId);
    const info = { baseCurrency: trip.base_currency as string, memberIds: new Set((members ?? []).map((m) => m.id as string)) };
    tripCache.set(tripId, info);
    return info;
  };

  const results: OpResult[] = [];
  // Ops run in the order the device queued them (a trip before its members, members before expenses).
  for (const op of parsed.data.ops) {
    results.push(await applyOne(op));
  }
  return NextResponse.json({ results });

  async function applyOne(op: Op): Promise<OpResult> {
    try {
      let data: Record<string, unknown> = { ...op.data };
      let entries: Array<{ memberId: string; amount: string }> = [];

      if (op.entity === "expense" || op.entity === "settlement") {
        const trip = await loadTrip(op.data.tripId);
        if (!trip) return { opId: op.opId, status: "rejected", error: "Trip not found on the server yet" };
        const known = (id: string) => trip.memberIds.has(id);

        if (op.entity === "expense") {
          const e = op.data;
          const participantIds = Object.keys(
            e.split.type === "equal" ? Object.fromEntries(e.split.members.map((m) => [m, 1])) :
            e.split.type === "exact" ? e.split.amounts :
            e.split.type === "percent" ? e.split.bps : e.split.shares,
          );
          if (!known(e.payerMemberId) || !participantIds.every(known)) {
            return { opId: op.opId, status: "rejected", error: "Expense refers to someone who isn't in this trip" };
          }
          // Server is the authority: recompute amounts with the shared ledger code.
          const computed = computeExpense({
            originalAmount: e.originalAmount,
            originalCurrency: e.originalCurrency,
            baseCurrency: trip.baseCurrency,
            fxRate: e.originalCurrency === trip.baseCurrency ? "1" : e.fxRate,
            payerMemberId: e.payerMemberId,
            split: e.split as SplitSpec,
          });
          data = { ...data, baseAmount: computed.baseAmount, shares: computed.shares };
          entries = computed.entries.map((x) => ({ memberId: x.memberId, amount: x.amount.toString() }));
        } else {
          const s = op.data;
          if (!known(s.fromMemberId) || !known(s.toMemberId) || s.fromMemberId === s.toMemberId) {
            return { opId: op.opId, status: "rejected", error: "Payment must be between two people in this trip" };
          }
          entries = computeSettlement(s).map((x) => ({ memberId: x.memberId, amount: x.amount.toString() }));
        }
      }

      const { data: res, error } = await supabase.rpc("nl_apply_op", {
        p_op: { opId: op.opId, entity: op.entity, entityId: op.entityId, baseVersion: op.baseVersion, deleted: op.deleted, data },
        p_entries: op.deleted ? [] : entries,
      });
      if (error) return { opId: op.opId, status: "rejected", error: error.message };

      const r = res as { status: OpResult["status"]; version?: number; row?: Record<string, unknown>; error?: string };
      if (op.entity === "member" && (r.status === "applied" || r.status === "duplicate")) {
        tripCache.delete(op.data.tripId); // a new member may be referenced later in this batch
      }
      return { opId: op.opId, status: r.status, version: r.version, row: r.row, error: r.error };
    } catch (e) {
      return { opId: op.opId, status: "rejected", error: e instanceof Error ? e.message : "Could not apply change" };
    }
  }
}
