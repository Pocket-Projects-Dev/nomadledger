import { NextResponse, type NextRequest } from "next/server";
import { folderUrl } from "@/lib/drive/api";
import { oauthEnv } from "@/lib/drive/oauth";
import { loadLink, ownerOf } from "@/lib/drive/service";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** What the Docs view's Google Drive card shows. configured=false hides the card (v10 behaviour). */
export async function GET(req: NextRequest) {
  if (!oauthEnv()) return json({ configured: false });
  const r = await ownerOf(req.nextUrl.searchParams.get("trip"));
  if (!r.ok) return json({ error: r.error }, r.status);
  const o = r.owner;
  let found;
  try { found = await loadLink(o); } catch (e) { return json({ error: e instanceof Error ? e.message : "Database unreachable" }, 503); }
  if (found.needsMigration) return json({ configured: true, needsMigration: true });
  const link = found.link;
  if (!link) return json({ configured: true, connected: false });

  const { data: members } = await o.supabase.from("members").select("id, display_name, is_owner").eq("trip_id", o.tripId).eq("deleted", false);
  const folders = Object.entries(link.member_folders ?? {})
    .map(([memberId, id]) => ({ memberId, id, m: (members ?? []).find((x) => String(x.id) === memberId) }))
    .filter((x) => x.m && !x.m.is_owner)
    .map((x) => ({ memberId: x.memberId, name: String(x.m!.display_name), url: folderUrl(x.id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return json({
    configured: true,
    connected: true,
    email: link.account_email,
    rootUrl: link.root_folder_id ? folderUrl(link.root_folder_id) : null,
    everyoneUrl: link.everyone_folder_id ? folderUrl(link.everyone_folder_id) : null,
    lastSyncAt: link.last_sync_at,
    lastError: link.last_error,
    folders,
  });
}
