import type { NextRequest } from "next/server";
import { getAdminSupabase } from "@/lib/supabase/admin";
import { getTranslations } from "@/lib/google/translations";
import { addressForTranslation } from "@/lib/plan/driver";
import { reply, signedIn } from "@/lib/server/owner";

export const dynamic = "force-dynamic";

/**
 * Sinhala and Tamil for stay addresses (the "Show the driver" card), signed in only. Answers from the
 * translations table when it can, so Google is asked once per address. No Google key: English only,
 * never an error the person has to deal with.
 */
export async function POST(req: NextRequest) {
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply(415, { error: "Send JSON." });
  const me = await signedIn();
  if ("error" in me) return me.error;
  const body = (await req.json().catch(() => null)) as { texts?: unknown } | null;
  const texts = Array.isArray(body?.texts) ? body.texts.filter((t): t is string => typeof t === "string").map((t) => addressForTranslation(t)).filter((t): t is string => !!t).slice(0, 10) : [];
  if (!texts.length) return reply(400, { error: "Nothing to translate." });
  const translations = await getTranslations(getAdminSupabase(), texts).catch(() => ({}));
  return reply(200, { translations });
}
