import { NextResponse, type NextRequest } from "next/server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "Add to Home Screen" on a friend's page: the icon opens their own page, not the owner's app. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!UUID.test(token)) return new NextResponse("Not found", { status: 404 });
  const p = req.nextUrl.searchParams.get("p");
  const k = req.nextUrl.searchParams.get("k");
  const start = `/g/${token}${p && UUID.test(p) ? `?p=${p}${k && /^[\w-]{16}$/.test(k) ? `&k=${k}` : ""}` : ""}`;
  return NextResponse.json({
    name: "Our trip · NomadLedger", short_name: "Our trip", start_url: start, scope: `/g/${token}`, id: start,
    display: "standalone", background_color: "#fafaf7", theme_color: "#fafaf7",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  }, { headers: { "content-type": "application/manifest+json", "cache-control": "no-store" } });
}
