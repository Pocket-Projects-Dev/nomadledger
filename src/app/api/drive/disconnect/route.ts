import { NextResponse, type NextRequest } from "next/server";
import { decryptToken } from "@/lib/drive/crypto";
import { revokeToken } from "@/lib/drive/oauth";
import { loadLink, ownerOf } from "@/lib/drive/service";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/**
 * Revokes the permission at Google and forgets it. The file map (drive_files) is kept, so
 * reconnecting doesn't duplicate anything. Cards and files already synced stay in the app.
 */
export async function POST(req: NextRequest) {
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) return json({ error: "Expected JSON" }, 415);
  let body: { tripId?: unknown };
  try { body = (await req.json()) as typeof body; } catch { return json({ error: "Invalid JSON" }, 400); }
  const r = await ownerOf(typeof body.tripId === "string" ? body.tripId : null);
  if (!r.ok) return json({ error: r.error }, r.status);
  const o = r.owner;
  const { link } = await loadLink(o).catch(() => ({ link: null }));
  let revoked = false;
  if (link) {
    try { revoked = await revokeToken(decryptToken(link.refresh_token_enc)); } catch { /* unreadable token: nothing to revoke */ }
    const { error } = await o.admin.from("drive_links").delete().eq("trip_id", o.tripId);
    if (error) return json({ error: "Couldn't disconnect. Try again in a minute." }, 503);
  }
  return json({ ok: true, revoked });
}
