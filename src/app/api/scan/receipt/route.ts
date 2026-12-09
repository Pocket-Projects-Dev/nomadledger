import type { NextRequest } from "next/server";
import { readReceipt } from "@/lib/scan/server";
import { reply, signedIn } from "@/lib/server/owner";

export const dynamic = "force-dynamic";

/** Owner: a receipt or UPI screenshot → amount, currency, what for, day. The photo and text aren't kept. */
export async function POST(req: NextRequest) {
  const me = await signedIn();
  if ("error" in me) return me.error;
  return readReceipt(req);
}
