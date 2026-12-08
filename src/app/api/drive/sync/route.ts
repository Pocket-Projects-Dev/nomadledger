import { NextResponse, type NextRequest } from "next/server";
import { oauthEnv } from "@/lib/drive/oauth";
import { DriveError } from "@/lib/drive/api";
import { explain, loadLink, lock, ownerOf, setLink, syncOnce, unlock } from "@/lib/drive/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** One round of two-way sync (up to ~6 files). The app calls again with the cursor until done. */
export async function POST(req: NextRequest) {
  if (!oauthEnv()) return json({ error: "Drive isn't set up on the server." }, 404);
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) return json({ error: "Expected JSON" }, 415);
  let body: { tripId?: unknown; cursor?: unknown };
  try { body = (await req.json()) as typeof body; } catch { return json({ error: "Invalid JSON" }, 400); }
  const r = await ownerOf(typeof body.tripId === "string" ? body.tripId : null);
  if (!r.ok) return json({ error: r.error }, r.status);
  const o = r.owner;

  let link;
  try { link = (await loadLink(o)).link; } catch (e) { return json({ error: e instanceof Error ? e.message : "Database unreachable" }, 503); }
  if (!link) return json({ error: "Drive isn't connected for this trip." }, 404);
  if (link.last_error === "reconnect") return json({ error: "reconnect" }, 401);
  if (!(await lock(o))) return json({ busy: true }, 409);
  try {
    return json(await syncOnce(o, link, body.cursor));
  } catch (e) {
    const x = explain(e);
    // Setup problems (Drive API off, etc.) are shown on the card until a sync works.
    if (e instanceof DriveError && x.status === 502) await setLink(o, { last_error: x.error.slice(0, 500) });
    return json({ error: x.error }, x.status);
  } finally {
    await unlock(o);
  }
}
