import { OpSchema, type Op, type OpResult, type PushResponse } from "./schema.ts";
import { computeExpense, computeSettlement } from "./compute.ts";
import { classifyDbError, type DbErrorLike } from "./classify.ts";
import type { SplitSpec } from "../ledger/split.ts";

export type TripInfo = {
  baseCurrency: string;
  memberIds: Set<string>;
  /** Shared cards on the server: id → holder. Empty before migration 006. */
  wallets?: Map<string, { holder: string; kind?: string }>;
};

/** What the server needs from the database. The route wires these to Supabase; tests use fakes. */
export type ApplyDeps = {
  /**
   * Trip and its member ids as the signed-in owner sees them. null = not visible (yet).
   * noAccess: the trip exists but this account can't see it (e.g. removed as organiser), so
   * waiting won't help.
   */
  loadTrip(tripId: string): Promise<{ trip: TripInfo | null; error: DbErrorLike; noAccess?: boolean }>;
  applyOp(op: Record<string, unknown>, entries: Array<{ memberId: string; amount: string }>): Promise<{
    data: unknown;
    error: DbErrorLike;
  }>;
  /** Plan changes (itinerary, packing, documents). Optional so older callers still type-check. */
  applyPlanOp?(op: Record<string, unknown>): Promise<{ data: unknown; error: DbErrorLike }>;
};

const tripIdOf = (op: Op): string | null => (op.entity === "trip" ? op.entityId : op.data.tripId);

/**
 * Applies a device's queued changes in order. Never throws for a bad or blocked change:
 * each one gets its own result, and a database that can't take writes stops the batch
 * with `halted`, keeping the results of everything applied before it.
 */
export async function applyOps(rawOps: unknown[], deps: ApplyDeps): Promise<PushResponse> {
  const results: OpResult[] = [];
  const tripCache = new Map<string, { trip: TripInfo | null; noAccess?: boolean }>();

  const loadTrip = async (tripId: string): Promise<{ trip: TripInfo | null; error: DbErrorLike; noAccess?: boolean }> => {
    const hit = tripCache.get(tripId);
    if (hit) return { ...hit, error: null };
    const res = await deps.loadTrip(tripId);
    if (!res.error) tripCache.set(tripId, { trip: res.trip, noAccess: res.noAccess });
    return res;
  };

  for (const raw of rawOps) {
    const parsed = OpSchema.safeParse(raw);
    const opId = typeof (raw as { opId?: unknown })?.opId === "string" ? String((raw as { opId: string }).opId) : "";
    if (!parsed.success) {
      if (opId) results.push({ opId, status: "rejected", error: `This change is malformed (${parsed.error.issues[0]?.path.join(".") || "payload"}).` });
      continue;
    }
    const op = parsed.data;
    let data: Record<string, unknown> = { ...op.data };
    let entries: Array<{ memberId: string; amount: string }> = [];

    // Everything except a trip needs its trip on the server first.
    if (op.entity !== "trip") {
      const tripId = tripIdOf(op)!;
      const { trip, error, noAccess } = await loadTrip(tripId);
      if (error) {
        const v = classifyDbError(error);
        if (v.kind === "halt") return { results, halted: { reason: v.message, kind: v.reason } };
        results.push({ opId: op.opId, status: "retry", error: v.message });
        continue;
      }
      if (!trip && noAccess) {
        results.push({ opId: op.opId, status: "rejected", error: "You no longer have access to this trip." });
        continue;
      }
      if (!trip) {
        results.push({ opId: op.opId, status: "retry", error: "Waiting for its trip to sync first" });
        continue;
      }
      const known = (id: string) => trip.memberIds.has(id);

      if (op.entity === "expense") {
        const e = op.data;
        const participantIds = Object.keys(
          e.split.type === "equal" ? Object.fromEntries(e.split.members.map((m) => [m, 1])) :
          e.split.type === "exact" ? e.split.amounts :
          e.split.type === "percent" ? e.split.bps : e.split.shares,
        );
        if (e.walletId) {
          const w = trip.wallets?.get(e.walletId);
          if (!w) {
            results.push({ opId: op.opId, status: "retry", error: "Waiting for its card to sync first" });
            continue;
          }
          if (w.holder !== e.payerMemberId) {
            results.push({ opId: op.opId, status: "rejected", error: "A card spend must be paid by the card's holder. Edit and save it again." });
            continue;
          }
        }
        if (!known(e.payerMemberId) || !participantIds.every(known)) {
          results.push({ opId: op.opId, status: "retry", error: "Waiting for someone in this expense to sync first. If you removed them, edit the expense." });
          continue;
        }
        try {
          // The server is the authority: amounts are recomputed with the same code the device uses.
          const computed = computeExpense({
            originalAmount: e.originalAmount,
            originalCurrency: e.originalCurrency,
            baseCurrency: trip.baseCurrency,
            fxRate: e.originalCurrency === trip.baseCurrency ? "1" : e.fxRate,
            payerMemberId: e.payerMemberId,
            split: e.split as SplitSpec,
          });
          data = { ...data, baseAmount: computed.baseAmount, shares: computed.shares };
          if (e.originalCurrency === trip.baseCurrency) data = { ...data, fxRate: "1", fxMethod: "same", fxRateDate: null, fxRefRate: null };
          entries = computed.entries.map((x) => ({ memberId: x.memberId, amount: x.amount.toString() }));
        } catch (err) {
          results.push({ opId: op.opId, status: "rejected", error: `The split doesn't work: ${err instanceof Error ? err.message : "invalid"}` });
          continue;
        }
      } else if (op.entity === "wallet") {
        if (!known(op.data.holderMemberId)) {
          results.push({ opId: op.opId, status: "retry", error: "Waiting for the card's holder to sync first" });
          continue;
        }
      } else if (op.entity === "topup") {
        const t = op.data;
        const w = trip.wallets?.get(t.walletId);
        if (!w || !known(t.memberId)) {
          results.push({ opId: op.opId, status: "retry", error: "Waiting for its card or person to sync first" });
          continue;
        }
        if (w.kind === "credit" && !op.deleted) {
          results.push({ opId: op.opId, status: "rejected", error: "Credit cards aren't topped up. Delete this top-up." });
          continue;
        }
        // Money from anyone but the holder is money given to the holder. The holder's own top-up moves nothing.
        entries = t.memberId === w.holder ? [] : [
          { memberId: t.memberId, amount: t.amount },
          { memberId: w.holder, amount: (-BigInt(t.amount)).toString() },
        ];
      } else if (op.entity === "plancheck") {
        if (!known(op.data.memberId)) {
          results.push({ opId: op.opId, status: "retry", error: "Waiting for that person to sync first" });
          continue;
        }
      } else if (op.entity === "claim") {
        // Deciding a friend's claim moves no money by itself; the payment it creates is its own op.
        entries = [];
      } else if (op.entity === "settlement") {
        const s = op.data;
        if (s.fromMemberId === s.toMemberId) {
          results.push({ opId: op.opId, status: "rejected", error: "A payment needs two different people" });
          continue;
        }
        if (!known(s.fromMemberId) || !known(s.toMemberId)) {
          results.push({ opId: op.opId, status: "retry", error: "Waiting for both people to sync first" });
          continue;
        }
        entries = computeSettlement(s).map((x) => ({ memberId: x.memberId, amount: x.amount.toString() }));
      }
    }

    const payload = { opId: op.opId, entity: op.entity, entityId: op.entityId, baseVersion: op.baseVersion, deleted: op.deleted, data };
    const isPlan = op.entity === "planitem" || op.entity === "plancheck";
    if (isPlan && !deps.applyPlanOp) {
      results.push({ opId: op.opId, status: "retry", error: "Waiting for the server to support the trip plan" });
      continue;
    }
    const { data: res, error } = isPlan ? await deps.applyPlanOp!(payload) : await deps.applyOp(payload, op.deleted ? [] : entries);
    if (error) {
      const v = classifyDbError(error);
      if (v.kind === "halt") return { results, halted: { reason: v.message, kind: v.reason } };
      results.push({ opId: op.opId, status: v.kind === "retry" ? "retry" : "rejected", error: v.message });
      continue;
    }

    const r = (res ?? {}) as { status?: OpResult["status"]; version?: number; row?: Record<string, unknown>; error?: string };
    const status = r.status ?? "rejected";
    if ((op.entity === "member" || op.entity === "trip" || op.entity === "wallet") && (status === "applied" || status === "duplicate")) {
      tripCache.delete(tripIdOf(op)!); // later ops in this batch may refer to it
    }
    results.push({ opId: op.opId, status, version: r.version, row: r.row, error: r.error });
  }
  return { results };
}
