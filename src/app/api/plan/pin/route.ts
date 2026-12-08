import { NextResponse, type NextRequest } from "next/server";
import { getServerSupabase, requireUser } from "@/lib/supabase/server";
import { isShortMapLink, parsePin } from "@/lib/plan/pins";

export const dynamic = "force-dynamic";
const GOOGLE = /^https:\/\/((www\.|maps\.)?google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl)\//i;

/**
 * Follows a short Google Maps share link (maps.app.goo.gl/…) to read the pin out of the full link.
 * Signed-in owners only, and only ever to Google hosts, so it can't be used to fetch anything else.
 */
export async function GET(req: NextRequest) {
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  let url = req.nextUrl.searchParams.get("u") ?? "";
  if (!isShortMapLink(url)) return NextResponse.json({ error: "Not a Google Maps share link" }, { status: 400 });
  for (let hop = 0; hop < 5; hop++) {
    const direct = parsePin(url);
    if (direct) return NextResponse.json({ pin: direct });
    if (!GOOGLE.test(url)) break;
    let res: Response;
    try {
      res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(6000), headers: { "user-agent": "Mozilla/5.0 NomadLedger" } });
    } catch {
      return NextResponse.json({ error: "Couldn't reach Google Maps. Paste the full link instead." }, { status: 502 });
    }
    const next = res.headers.get("location");
    if (!next) {
      const body = res.ok ? (await res.text()).slice(0, 200000) : "";
      const inPage = parsePin(body.match(/https:\/\/www\.google\.[a-z.]+\/maps[^"'\s<>]+/)?.[0] ?? "");
      return inPage ? NextResponse.json({ pin: inPage }) : NextResponse.json({ error: "No pin in that link. Open it, then copy the full link from the address bar." }, { status: 404 });
    }
    url = new URL(next, url).toString();
  }
  const last = parsePin(url);
  return last ? NextResponse.json({ pin: last }) : NextResponse.json({ error: "No pin in that link. Open it, then copy the full link from the address bar." }, { status: 404 });
}
