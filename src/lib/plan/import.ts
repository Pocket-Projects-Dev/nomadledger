import { z } from "zod";
import type { LocalPlanItem, PackScope } from "../local/types.ts";
export { whoTicks } from "./format.ts";

/**
 * A trip plan file: itinerary stops with places and stays, a packing list and documents.
 * Plain JSON so it can be written by hand or generated, and checked before anything is saved.
 */
const name = z.string().trim().min(1).max(60);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const web = z.string().max(1000).regex(/^https?:\/\//);
export const PlanFileSchema = z.object({
  app: z.literal("nomadledger-plan"),
  format: z.literal(1),
  title: z.string().max(80).optional(),
  country: z.string().max(60).optional(),
  you: name.optional(),
  people: z.array(name).max(50).default([]),
  itinerary: z.array(z.object({
    base: z.string().trim().min(1).max(120),
    checkIn: day.optional(),
    checkOut: day.optional(),
    note: z.string().max(2000).optional(),
    stay: z.object({ name: z.string().trim().min(1).max(120), address: z.string().max(500).optional(), url: web.optional(), note: z.string().max(2000).optional() }).optional(),
    areas: z.array(z.object({ area: z.string().trim().min(1).max(60), places: z.array(z.string().trim().min(1).max(120)).max(100) })).max(30).default([]),
  })).max(60).default([]),
  ideas: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
  checklist: z.array(z.object({
    item: z.string().trim().min(1).max(120),
    type: z.enum(["everyone", "shared", "assigned", "optional", "reminder"]),
    for: z.array(name).max(50).optional(),
    note: z.string().max(500).optional(),
  })).max(300).default([]),
  documents: z.array(z.object({ title: z.string().trim().min(1).max(120), note: z.string().max(2000).optional(), url: web.optional() })).max(50).default([]),
});
export type PlanFile = z.infer<typeof PlanFileSchema>;

export function parsePlanFile(text: string): { ok: true; plan: PlanFile } | { ok: false; error: string } {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { ok: false, error: "That file isn't a plan file (it isn't valid JSON)." }; }
  if ((json as { app?: unknown })?.app !== "nomadledger-plan") return { ok: false, error: "That file isn't a NomadLedger plan file." };
  const r = PlanFileSchema.safeParse(json);
  if (!r.success) {
    const where = r.error.issues[0]?.path.join(" › ") || "the file";
    return { ok: false, error: `The plan file has a problem in ${where}. Nothing was changed.` };
  }
  return { ok: true, plan: r.data };
}

const norm = (s: string) => s.trim().toLowerCase();

/** Which people in the file are already in the trip (by first name), and which are new. */
export function matchPeople(plan: PlanFile, members: Array<{ id: string; displayName: string; isOwner: boolean; deleted?: boolean }>) {
  const live = members.filter((m) => !m.deleted);
  const owner = live.find((m) => m.isOwner);
  const byName = new Map<string, string>();
  const missing: string[] = [];
  const names = [...new Set([...plan.people, ...plan.checklist.flatMap((c) => c.for ?? []), ...(plan.you ? [plan.you] : [])])];
  for (const n of names) {
    const key = norm(n);
    if (owner && plan.you && norm(plan.you) === key) { byName.set(key, owner.id); continue; }
    const hit = live.find((m) => norm(m.displayName) === key || norm(m.displayName).split(/\s+/)[0] === key.split(/\s+/)[0]);
    if (hit) byName.set(key, hit.id);
    else missing.push(n.trim());
  }
  return { byName, missing };
}

type NewItem = Omit<LocalPlanItem, "id" | "tripId" | "version" | "deleted" | "createdAt" | "updatedAt" | "addedBy">;

/**
 * Turns a plan file into plan items, in display order. `idOf` gives each new item an id (so the
 * caller controls id generation) and `memberOf` maps a person's name to a member id.
 */
export function planItemsFromFile(plan: PlanFile, idOf: () => string, memberOf: (name: string) => string | undefined): Array<NewItem & { id: string }> {
  const out: Array<NewItem & { id: string }> = [];
  let pos = 0;
  const blank = { parentId: null, area: null, note: null, url: null, startsOn: null, endsOn: null, scope: null as PackScope | null, assigneeIds: [] as string[] };
  for (const b of plan.itinerary) {
    const baseId = idOf();
    out.push({ ...blank, id: baseId, kind: "base", title: b.base, note: b.note ?? null, startsOn: b.checkIn ?? null, endsOn: b.checkOut ?? null, position: pos++ });
    if (b.stay) out.push({ ...blank, id: idOf(), kind: "stay", parentId: baseId, title: b.stay.name, note: [b.stay.address, b.stay.note].filter(Boolean).join("\n") || null, url: b.stay.url ?? null, startsOn: b.checkIn ?? null, endsOn: b.checkOut ?? null, position: pos++ });
    for (const a of b.areas) for (const p of a.places) out.push({ ...blank, id: idOf(), kind: "place", parentId: baseId, area: a.area, title: p, position: pos++ });
  }
  for (const i of plan.ideas) out.push({ ...blank, id: idOf(), kind: "idea", title: i, position: pos++ });
  for (const c of plan.checklist) {
    if (c.type === "reminder") { out.push({ ...blank, id: idOf(), kind: "note", title: c.item, note: c.note ?? null, position: pos++ }); continue; }
    const scope: PackScope = c.type === "everyone" ? "each" : c.type === "shared" ? "shared" : "some";
    const assigneeIds = c.type === "assigned" ? (c.for ?? []).map((n) => memberOf(n)).filter((x): x is string => !!x) : [];
    out.push({ ...blank, id: idOf(), kind: "pack", title: c.item, note: c.note ?? null, scope, assigneeIds, position: pos++ });
  }
  for (const d of plan.documents) out.push({ ...blank, id: idOf(), kind: "doc", title: d.title, note: d.note ?? null, url: d.url ?? null, position: pos++ });
  return out;
}

