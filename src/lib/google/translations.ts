import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { googleKey, translate } from "./api";
import { LANGS, type DriverLangs, type Lang } from "../plan/driver";

/**
 * Stay addresses in Sinhala and Tamil for the "Show the driver" card. Looked up in the translations
 * table first (server-only), so Google is asked once per address and language; misses go to Google
 * Translate and are kept. No key, or Google down: whatever is already kept, and English otherwise.
 */
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

export async function getTranslations(admin: SupabaseClient | null, texts: string[], langs: readonly Lang[] = LANGS, timeoutMs = 15_000): Promise<Record<string, DriverLangs>> {
  const uniq = [...new Set(texts.map((t) => t.trim()).filter((t) => t.length > 0 && t.length <= 300))].slice(0, 20);
  const out: Record<string, DriverLangs> = Object.fromEntries(uniq.map((t) => [t, {}]));
  if (!uniq.length) return out;
  const byHash = new Map(uniq.map((t) => [hash(t), t]));

  if (admin) {
    const { data } = await admin.from("translations").select("source_hash, lang, text").in("source_hash", [...byHash.keys()]);
    for (const r of (data ?? []) as Array<{ source_hash: string; lang: Lang; text: string }>) {
      const t = byHash.get(r.source_hash);
      if (t && langs.includes(r.lang)) out[t][r.lang] = r.text;
    }
  }
  if (!googleKey()) return out;

  for (const lang of langs) {
    const missing = uniq.filter((t) => !out[t][lang]);
    if (!missing.length) continue;
    let got: string[];
    try { got = await translate(missing, lang, timeoutMs); } catch { continue; }
    const rows = missing.map((t, i) => ({ t, text: got[i]?.trim().slice(0, 1000) ?? "" })).filter((x) => x.text);
    rows.forEach((x) => { out[x.t][lang] = x.text; });
    if (admin && rows.length) {
      await admin.from("translations").upsert(rows.map((x) => ({ source_hash: hash(x.t), lang, source: x.t, text: x.text })), { onConflict: "source_hash,lang" });
    }
  }
  return out;
}
