import type { NextRequest } from "next/server";
import { isUuid } from "@/lib/share/keys";
import { cleanVotes } from "@/lib/plan/votes";
import { NEED_014, missingFn, ownerContext, reply } from "@/lib/server/owner";

export const dynamic = "force-dynamic";

/** Votes on the trip's ideas (owner). Votes live on the server only (idea_votes, migration 014). */
export async function GET(req: NextRequest) {
  const trip = req.nextUrl.searchParams.get("trip") ?? "";
  if (!isUuid(trip)) return reply(400, { error: "Bad trip" });
  const o = await ownerContext();
  if ("error" in o) return o.error;
  const { data, error } = await o.admin.rpc("nl_idea_votes", { p_owner: o.userId, p_trip: trip });
  if (error) return reply(missingFn(error) ? 409 : 502, { error: missingFn(error) ? NEED_014 : "Couldn't reach the server. Try again." });
  const r = data as { status?: string; votes?: unknown } | null;
  // Not on the server yet (a new trip still syncing): nothing to show, not an error.
  if (r?.status !== "ok") return reply(200, { votes: {}, synced: false });
  return reply(200, { votes: cleanVotes(r.votes) });
}

/** The owner's own 👍 (as their person on the trip). */
export async function POST(req: NextRequest) {
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply(415, { error: "Send JSON." });
  const body = (await req.json().catch(() => null)) as { trip?: string; item?: string; vote?: boolean } | null;
  if (!isUuid(body?.trip) || !isUuid(body?.item) || typeof body?.vote !== "boolean") return reply(400, { error: "That didn't look right." });
  const o = await ownerContext();
  if ("error" in o) return o.error;
  const { data, error } = await o.admin.rpc("nl_owner_vote", { p_owner: o.userId, p_trip: body.trip, p_item: body.item, p_vote: body.vote });
  if (error) return reply(missingFn(error) ? 409 : 502, { error: missingFn(error) ? NEED_014 : "Couldn't reach the server. Try again." });
  const r = data as { status?: string; error?: string; votes?: unknown } | null;
  if (r?.status === "not_yours") return reply(404, { error: "That trip isn't yours, or it hasn't synced yet." });
  if (r?.status !== "applied") return reply(409, { error: r?.error ?? "Couldn't save that." });
  return reply(200, { votes: Array.isArray(r.votes) ? r.votes.filter((x): x is string => typeof x === "string") : [] });
}
