import "server-only";
import type { NextRequest } from "next/server";
import { GoogleError, googleKey, visionImage } from "@/lib/google/api";
import { parseReceipt } from "./receipt";
import { MAX_BYTES } from "@/lib/plan/fileinfo";
import { reply } from "@/lib/server/owner";

const IMAGE = /^image\/(jpeg|png|webp|heic)$/;

/** Shared by the owner's and friends' scan routes: photo in, four guesses out. Nothing is stored. */
export async function readReceipt(req: NextRequest) {
  if (!googleKey()) return reply(503, { error: "Scanning needs GOOGLE_CLOUD_API_KEY in Vercel. Type it in for now." });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return reply(400, { error: "Take or pick a photo." });
  if (file.size > MAX_BYTES) return reply(413, { error: "That photo is over 4 MB." });
  if (!IMAGE.test(file.type)) return reply(415, { error: "Use a photo or screenshot (JPG or PNG)." });
  const hint = String(form?.get("currency") ?? "").toUpperCase();
  try {
    const text = await visionImage(new Uint8Array(await file.arrayBuffer()));
    if (!text.trim()) return reply(200, { guess: null, error: "Couldn't read any text. Try a sharper photo." });
    const g = parseReceipt(text, /^[A-Z]{3}$/.test(hint) ? hint : "INR");
    return reply(200, { guess: { amount: g.amount, currency: g.currency, title: g.title, date: g.date } });
  } catch (e) {
    if (e instanceof GoogleError) return reply(e.status, { error: e.message });
    return reply(502, { error: "Couldn't read that photo. Try again." });
  }
}
