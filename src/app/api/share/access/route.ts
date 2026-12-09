import { NextResponse, type NextRequest } from "next/server";
import { getServerSupabase, requireUser } from "@/lib/supabase/server";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { dobHash, dobKeyId, isUuid } from "@/lib/share/keys";
import { parseDob } from "@/lib/share/dob";

export const dynamic = "force-dynamic";

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const ACTIONS = new Set(["set", "clear", "unlock", "signout"]);

type Row = { memberId: string; set: boolean; hashKey: string | null; failed: number; locked: boolean; permanent: boolean; lockedUntil: string | null; signIns: number; lastSignInAt: string | null; lastDevice: string | null };

const missingFn = (e: { code?: string; message: string }) => e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist/i.test(e.message);

/** Signed-in owner + the server's client. The database functions check the trip is theirs. */
async function owner() {
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return { error: json({ error: auth.error }, auth.status) } as const;
  const admin = getAdminSupabase();
  const keyId = dobKeyId();
  if (!admin || !keyId) return { error: json({ error: "Add SUPABASE_SECRET_KEY in Vercel first." }, 503) } as const;
  return { userId: auth.userId, admin, keyId } as const;
}

async function list(o: { userId: string; admin: NonNullable<ReturnType<typeof getAdminSupabase>>; keyId: string }, tripId: string) {
  const { data, error } = await o.admin.rpc("nl_guest_access_list", { p_owner: o.userId, p_trip: tripId });
  if (error) return json({ error: missingFn(error) ? "Run database/migrations/013_guest_sign_in.sql in Supabase first." : "Couldn't reach the server. Try again." }, missingFn(error) ? 409 : 502);
  const r = data as { status: string; people?: Row[] };
  if (r.status !== "ok") return json({ error: "That trip isn't yours, or it hasn't synced yet." }, 404);
  // Never the fingerprint; "needsReset" when it was made with a different server secret.
  const people = Object.fromEntries((r.people ?? []).map((p) => [p.memberId, {
    set: p.set, needsReset: p.set && p.hashKey !== o.keyId, failed: p.failed, locked: p.locked, permanent: p.permanent,
    lockedUntil: p.lockedUntil, signIns: p.signIns, lastSignInAt: p.lastSignInAt, lastDevice: p.lastDevice,
  }]));
  return json({ people });
}

/** The owner's People screen: who has a date of birth set, who signed in where, who's locked out. */
export async function GET(req: NextRequest) {
  const tripId = req.nextUrl.searchParams.get("trip") ?? "";
  if (!isUuid(tripId)) return json({ error: "Bad trip" }, 400);
  const o = await owner();
  if ("error" in o) return o.error;
  return list(o, tripId);
}

/** Set or remove a date of birth, unlock after wrong tries, or sign a person out of every phone. */
export async function POST(req: NextRequest) {
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return json({ error: "Send JSON." }, 415);
  const body = (await req.json().catch(() => null)) as { trip?: string; member?: string; action?: string; dob?: string } | null;
  const tripId = String(body?.trip ?? "");
  const memberId = String(body?.member ?? "");
  const action = String(body?.action ?? "");
  if (!isUuid(tripId) || !isUuid(memberId) || !ACTIONS.has(action)) return json({ error: "That didn't look right." }, 400);
  let hash: string | null = null;
  if (action === "set") {
    const iso = parseDob(String(body?.dob ?? ""));
    if (!iso) return json({ error: "Type the date as day/month/year, e.g. 12/03/1998." }, 400);
    hash = dobHash(memberId, iso);
  }
  const o = await owner();
  if ("error" in o) return o.error;
  const { data, error } = await o.admin.rpc("nl_guest_access_admin", {
    p_owner: o.userId, p_trip: tripId, p_member: memberId, p_action: action, p_hash: hash, p_key: action === "set" ? o.keyId : null,
  });
  if (error) return json({ error: missingFn(error) ? "Run database/migrations/013_guest_sign_in.sql in Supabase first." : "Couldn't reach the server. Try again." }, missingFn(error) ? 409 : 502);
  const status = (data as { status?: string } | null)?.status;
  if (status === "no_member") return json({ error: "This person hasn't synced yet. Wait for the sync pill to clear, then try again." }, 409);
  if (status === "owner") return json({ error: "You sign in with your email code, not a date of birth." }, 400);
  if (status !== "ok") return json({ error: "That trip isn't yours, or it hasn't synced yet." }, 404);
  return list(o, tripId);
}
