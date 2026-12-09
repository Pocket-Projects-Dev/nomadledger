import { type NextRequest } from "next/server";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { canSee, cookieName, viewerFor } from "@/lib/share/keys";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const text = (status: number, msg: string) =>
  new Response(msg, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/**
 * A friend opens or downloads a document's file. The file never gets a public link: the server
 * checks the share link, that the item is in this trip, and (for "only these people" documents)
 * that the person signed in with their date of birth or holds their own link key, then passes the file through.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string; itemId: string }> }) {
  const { token, itemId } = await params;
  if (!UUID.test(token) || !UUID.test(itemId)) return text(404, "Not found");
  const admin = getAdminSupabase();
  if (!admin) return text(503, "Sharing isn't set up on this app yet.");

  const { data: trip } = await admin.from("trips").select("id").eq("share_token", token).eq("deleted", false).maybeSingle();
  if (!trip) return text(404, "This link isn't active any more.");
  const { data: item } = await admin.from("plan_items").select("kind, assignee_ids, file_path, file_name, file_type, deleted, trip_id")
    .eq("id", itemId).eq("trip_id", trip.id).maybeSingle();
  if (!item || item.deleted || !item.file_path) return text(404, "That file isn't here any more.");

  const q = req.nextUrl.searchParams;
  const viewer = await viewerFor(admin, token, { p: q.get("p"), k: q.get("k"), s: q.get("s") }, req.cookies.get(cookieName(token))?.value);
  const { data: owner } = await admin.from("members").select("id").eq("trip_id", trip.id).eq("is_owner", true).eq("deleted", false).maybeSingle();
  if (!canSee(item, viewer, owner?.id ? String(owner.id) : null)) return text(403, "This document is only for the people it's shared with. Open the trip link, tap your name and type your date of birth.");

  const { data: blob, error } = await admin.storage.from("trip-files").download(String(item.file_path));
  if (error || !blob) return text(502, "Couldn't fetch the file. Try again in a minute.");
  const name = String(item.file_name ?? "document").replace(/[\r\n"]/g, "");
  const ascii = name.replace(/[^\x20-\x7e]/g, "_");
  const disposition = `${q.get("dl") ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
  return new Response(blob.stream(), {
    status: 200,
    headers: {
      "content-type": String(item.file_type ?? "application/octet-stream"),
      "content-disposition": disposition,
      "content-length": String(blob.size),
      "x-content-type-options": "nosniff",
      // The phone keeps a copy (service worker) for no-signal moments; nothing in between may.
      "cache-control": "private, no-cache",
    },
  });
}
