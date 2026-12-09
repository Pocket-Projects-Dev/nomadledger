import type { NextRequest } from "next/server";
import { isUuid } from "@/lib/share/keys";
import { NEED_014, missingFn, ownerContext, reply } from "@/lib/server/owner";

export const dynamic = "force-dynamic";

/** Expenses friends sent for the owner to add (waiting ones, plus two weeks of decided ones). */
export async function GET(req: NextRequest) {
  const trip = req.nextUrl.searchParams.get("trip") ?? "";
  if (!isUuid(trip)) return reply(400, { error: "Bad trip" });
  const o = await ownerContext();
  if ("error" in o) return o.error;
  const { data, error } = await o.admin.rpc("nl_expense_requests_list", { p_owner: o.userId, p_trip: trip });
  if (error) return reply(missingFn(error) ? 409 : 502, { error: missingFn(error) ? NEED_014 : "Couldn't reach the server. Try again." });
  const r = data as { status?: string; requests?: unknown[] } | null;
  // Not on the server yet (a new trip still syncing): nothing waiting.
  if (r?.status !== "ok") return reply(200, { requests: [], synced: false });
  return reply(200, { requests: r.requests ?? [] });
}

/**
 * Approve (after the owner saved it as an expense on their phone: the expense id comes along) or
 * reject. "not_synced" means the expense hasn't reached the server yet; the phone tries again later.
 */
export async function POST(req: NextRequest) {
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply(415, { error: "Send JSON." });
  const b = (await req.json().catch(() => null)) as { trip?: string; request?: string; action?: string; expense?: string } | null;
  if (!isUuid(b?.trip) || !isUuid(b?.request) || (b?.action !== "approve" && b?.action !== "reject")) return reply(400, { error: "That didn't look right." });
  if (b.action === "approve" && !isUuid(b.expense)) return reply(400, { error: "That didn't look right." });
  const o = await ownerContext();
  if ("error" in o) return o.error;
  const { data, error } = await o.admin.rpc("nl_expense_request_decide", {
    p_owner: o.userId, p_trip: b.trip, p_request: b.request, p_action: b.action, p_expense: b.action === "approve" ? b.expense : null,
  });
  if (error) return reply(missingFn(error) ? 409 : 502, { error: missingFn(error) ? NEED_014 : "Couldn't reach the server. Try again." });
  const status = (data as { status?: string } | null)?.status ?? "error";
  if (status === "ok") return reply(200, { status });
  if (status === "not_synced") return reply(202, { status, error: "The expense hasn't synced yet. It'll be marked added once it has." });
  if (status === "decided") return reply(409, { status, error: "Already decided." });
  if (status === "not_found" || status === "not_yours") return reply(404, { status, error: "That request isn't on this trip any more." });
  return reply(400, { status, error: "That didn't look right." });
}
