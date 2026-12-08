import { type NextRequest } from "next/server";
import { getServerSupabase, requireUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (status: number, msg: string) => new Response(msg, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/** The trip owner opens a document's file with their own sign-in (row level security on the item and the file). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await params;
  if (!UUID.test(itemId)) return text(404, "Not found");
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return text(auth.status, auth.status === 401 ? "Sign in to open this file." : auth.error);
  const { data: item } = await supabase.from("plan_items").select("file_path, file_name, file_type, deleted").eq("id", itemId).maybeSingle();
  if (!item || item.deleted || !item.file_path) return text(404, "That file isn't here any more.");
  const { data: blob, error } = await supabase.storage.from("trip-files").download(String(item.file_path));
  if (error || !blob) return text(502, "Couldn't fetch the file. Try again in a minute.");
  const name = String(item.file_name ?? "document").replace(/[\r\n"]/g, "");
  const ascii = name.replace(/[^\x20-\x7e]/g, "_");
  return new Response(blob.stream(), {
    headers: {
      "content-type": String(item.file_type ?? "application/octet-stream"),
      "content-disposition": `${req.nextUrl.searchParams.get("dl") ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "content-length": String(blob.size),
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-cache",
    },
  });
}
