import type { LocalPlanItem } from "../local/types.ts";

/**
 * The trip's own search engine: no AI, no server, works with no signal. Every place, stay, stop,
 * idea, packing item and document (with its notes) is searchable; small typos are forgiven.
 */
export type SearchHit = {
  item: LocalPlanItem; label: string; where: string | null; score: number;
};

const KIND_LABEL: Record<LocalPlanItem["kind"], string> = {
  base: "Stop", place: "Place", stay: "Stay", pack: "Packing", doc: "Document", idea: "Idea", note: "Tip",
};

export const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9@+]+/g, " ").trim();
const words = (s: string) => norm(s).split(" ").filter(Boolean);

/** True when a and b differ by at most one letter (added, dropped, changed or swapped). */
export function nearly(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true; // changed
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2); // swapped
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1); // dropped / added
}

export function searchPlan(items: LocalPlanItem[], query: string, limit = 30): SearchHit[] {
  const q = words(query);
  if (!q.length) return [];
  const live = items.filter((i) => !i.deleted);
  const baseTitle = new Map(live.filter((i) => i.kind === "base").map((b) => [b.id, b.title]));
  const hits: SearchHit[] = [];
  for (const item of live) {
    const where = item.parentId ? baseTitle.get(item.parentId) ?? null : null;
    const titleWords = words(item.title);
    const otherWords = words([item.area, where, item.note, item.fileName].filter(Boolean).join(" "));
    let score = 0;
    let all = true;
    for (const t of q) {
      let best = 0;
      for (const w of titleWords) best = Math.max(best, w === t ? 12 : w.startsWith(t) ? 10 : w.includes(t) && t.length >= 3 ? 6 : t.length >= 4 && nearly(w, t) ? 5 : 0);
      for (const w of otherWords) best = Math.max(best, w === t ? 5 : w.startsWith(t) ? 4 : w.includes(t) && t.length >= 3 ? 2 : t.length >= 4 && nearly(w, t) ? 1 : 0);
      if (!best) { all = false; break; }
      score += best;
    }
    if (!all) continue;
    if (norm(item.title).startsWith(norm(query))) score += 8; // the whole query starts the name
    if (item.kind === "stay" || item.kind === "base") score += 1;
    hits.push({ item, label: KIND_LABEL[item.kind], where: item.kind === "base" ? null : where ?? item.area, score });
  }
  return hits.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title)).slice(0, limit);
}
