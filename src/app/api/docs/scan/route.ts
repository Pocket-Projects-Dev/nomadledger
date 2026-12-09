import type { NextRequest } from "next/server";
import { GoogleError, googleKey, visionImage, visionPdf } from "@/lib/google/api";
import { classifyPages } from "@/lib/docs/classify";
import { MAX_BYTES, typeOf } from "@/lib/plan/fileinfo";
import { reply, signedIn } from "@/lib/server/owner";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Person = { id: string; displayName: string };
type Stay = { id: string; title: string; note: string | null };

/**
 * "Drop documents" (owner): reads a PDF or photo with Google Vision and says what each group of
 * pages is and whose. The read text stays here: it's classified on the server and only the result
 * (type, pages, matched person, date of birth on an ETA) goes back. Nothing is stored.
 */
export async function POST(req: NextRequest) {
  const me = await signedIn();
  if ("error" in me) return me.error;
  if (!googleKey()) return reply(503, { error: "Reading documents needs GOOGLE_CLOUD_API_KEY in Vercel." });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return reply(400, { error: "Pick a file." });
  if (file.size > MAX_BYTES) return reply(413, { error: `${file.name} is over 4 MB.` });
  const type = typeOf(file);
  if (!type) return reply(415, { error: `${file.name}: only PDFs and photos.` });

  let people: Person[] = [], stays: Stay[] = [];
  try {
    const ctx = JSON.parse(String(form?.get("context") ?? "{}")) as { people?: unknown; stays?: unknown };
    people = (Array.isArray(ctx.people) ? ctx.people : []).filter((p): p is Person => !!p && typeof p.id === "string" && typeof p.displayName === "string").slice(0, 60)
      .map((p) => ({ id: p.id, displayName: p.displayName.slice(0, 80) }));
    stays = (Array.isArray(ctx.stays) ? ctx.stays : []).filter((s): s is Stay => !!s && typeof s.id === "string" && typeof s.title === "string").slice(0, 40)
      .map((s) => ({ id: s.id, title: s.title.slice(0, 120), note: typeof s.note === "string" ? s.note.slice(0, 2000) : null }));
  } catch { /* no context: groups come back unassigned */ }

  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const { pages, totalPages } = type === "application/pdf" ? await visionPdf(bytes) : { pages: [await visionImage(bytes)], totalPages: 1 };
    const groups = classifyPages(pages, people, stays);
    return reply(200, { groups, totalPages, readPages: pages.length });
  } catch (e) {
    if (e instanceof GoogleError) return reply(e.status, { error: e.message });
    return reply(502, { error: "Couldn't read that file. Is it a normal (not password-protected) PDF?" });
  }
}
