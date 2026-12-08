import { NextResponse, type NextRequest } from "next/server";
import { oauthEnv } from "@/lib/drive/oauth";
import { folderStatus } from "@/lib/drive/exports";
import { accessFor, explain, loadLink, ownerOf } from "@/lib/drive/service";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** For "Folders to share": whether each person's folder is shared yet and how many files are in it. Two Drive calls. */
export async function GET(req: NextRequest) {
  if (!oauthEnv()) return json({ error: "Drive isn't set up on the server." }, 404);
  const r = await ownerOf(req.nextUrl.searchParams.get("trip"));
  if (!r.ok) return json({ error: r.error }, r.status);
  const o = r.owner;
  try {
    const { link } = await loadLink(o);
    if (!link?.root_folder_id) return json({ folders: {} });
    if (link.last_error === "reconnect") return json({ error: "reconnect" }, 401);
    const api = await accessFor(o, link);
    return json({ folders: await folderStatus(api, link.root_folder_id, link.member_folders ?? {}) });
  } catch (e) {
    const x = explain(e);
    return json({ error: x.error }, x.status);
  }
}
