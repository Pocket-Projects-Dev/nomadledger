import { NextResponse, type NextRequest } from "next/server";
import { oauthEnv } from "@/lib/drive/oauth";
import { EXPORT_KINDS, MAX_EXPORT_CHARS, saveExport, type ExportKind } from "@/lib/drive/exports";
import { accessFor, explain, loadLink, ownerOf } from "@/lib/drive/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/**
 * Saves the owner's backup file or the trip's expense sheet into Backups/ in the trip's Drive folder.
 * The phone builds the content (the same backup and CSV it already makes), so this just stores it.
 */
export async function POST(req: NextRequest) {
  if (!oauthEnv()) return json({ error: "Drive isn't set up on the server." }, 404);
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) return json({ error: "Expected JSON" }, 415);
  let body: { tripId?: unknown; kind?: unknown; content?: unknown };
  try { body = (await req.json()) as typeof body; } catch { return json({ error: "Invalid JSON" }, 400); }
  const kind = body.kind as ExportKind;
  if (!EXPORT_KINDS.includes(kind)) return json({ error: "Unknown export" }, 400);
  if (typeof body.content !== "string" || !body.content.length || body.content.length > MAX_EXPORT_CHARS) return json({ error: "Too big to send (over 4 MB)" }, 413);
  const r = await ownerOf(typeof body.tripId === "string" ? body.tripId : null);
  if (!r.ok) return json({ error: r.error }, r.status);
  const o = r.owner;
  try {
    const { link } = await loadLink(o);
    if (!link) return json({ error: "Drive isn't connected for this trip." }, 404);
    if (link.last_error === "reconnect") return json({ error: "reconnect" }, 401);
    if (!link.root_folder_id) return json({ error: "Sync once first, so the trip folder exists." }, 409);
    const { data: trip } = await o.supabase.from("trips").select("name").eq("id", o.tripId).maybeSingle();
    const api = await accessFor(o, link);
    const saved = await saveExport(api, { rootId: link.root_folder_id, tripId: o.tripId, tripName: String(trip?.name ?? "Trip"), kind, content: body.content });
    return json({ ok: true, url: saved.url, at: new Date().toISOString() });
  } catch (e) {
    const x = explain(e);
    return json({ error: x.error }, x.status);
  }
}
