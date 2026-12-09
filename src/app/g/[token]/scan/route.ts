import type { NextRequest } from "next/server";
import { verifiedFriend } from "@/lib/share/guestAuth";
import { readReceipt } from "@/lib/scan/server";
import { reply } from "@/lib/server/owner";

export const dynamic = "force-dynamic";

/** A signed-in friend scans a receipt or UPI screenshot for their "Add an expense" form. Nothing is kept. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const p = req.nextUrl.searchParams;
  const who = await verifiedFriend(req, token, { p: p.get("p"), k: p.get("k"), s: p.get("s") });
  if (!who.ok) return reply(who.status, { error: who.error, code: who.code });
  return readReceipt(req);
}
