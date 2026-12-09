import type { LocalPlanItem } from "../local/types.ts";

/**
 * A friend's ticks and adds made with no signal wait on their phone (localStorage) and are sent,
 * in order, the moment there's signal. Until then they show on the page as if done.
 * Ticks are safe to resend (the last one wins); adds carry their own id, so a resend can't duplicate.
 */
export type QueuedCheck = { qid: string; action: "check"; itemId: string; checked: boolean; group: boolean };
export type QueuedAdd = { qid: string; action: "add"; id: string; kind: "place" | "idea" | "pack"; title: string; parentId: string | null; area: string | null; lat?: number; lng?: number };
/** A 👍 on an idea (v14). Like ticks, only the latest per idea matters. */
export type QueuedVote = { qid: string; action: "vote"; itemId: string; vote: boolean };
export type Queued = QueuedCheck | QueuedAdd | QueuedVote;
export type Check = { itemId: string; memberId: string; checked: boolean };

export const queueKey = (token: string, memberId: string) => `nl_queue_${token}_${memberId}`;

export function readQueue(storage: Pick<Storage, "getItem"> | null, key: string): Queued[] {
  try {
    const v = JSON.parse(storage?.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => x && (x.action === "check" || x.action === "add" || x.action === "vote")).slice(0, 200) : [];
  } catch { return []; }
}
export function writeQueue(storage: Pick<Storage, "setItem" | "removeItem"> | null, key: string, q: Queued[]): void {
  try { if (q.length) storage?.setItem(key, JSON.stringify(q)); else storage?.removeItem(key); } catch { /* storage full or blocked */ }
}

/** Only the latest tick per item matters: drop earlier ones for the same item. */
export function enqueue(q: Queued[], next: Queued): Queued[] {
  if (next.action === "check") return [...q.filter((x) => !(x.action === "check" && x.itemId === next.itemId)), next];
  if (next.action === "vote") return [...q.filter((x) => !(x.action === "vote" && x.itemId === next.itemId)), next];
  return [...q, next];
}

/** What the page shows: what the server said, with this phone's waiting changes on top. */
export function applyQueue(items: LocalPlanItem[], checks: Check[], q: Queued[], meId: string, tripId: string): { items: LocalPlanItem[]; checks: Check[] } {
  let outItems = items;
  let outChecks = checks;
  const maxPos = items.reduce((m, x) => Math.max(m, x.position), 0);
  let added = 0;
  q.forEach((a) => {
    if (a.action === "add") {
      if (outItems.some((x) => x.id === a.id)) return;
      added++;
      outItems = [...outItems, {
        id: a.id, tripId, kind: a.kind, parentId: a.parentId, area: a.area, title: a.title, note: null, url: null, startsOn: null, endsOn: null,
        scope: a.kind === "pack" ? "each" : null, assigneeIds: [], position: maxPos + added, addedBy: meId, version: 0, deleted: false,
        createdAt: "", updatedAt: "", lat: a.lat ?? null, lng: a.lng ?? null,
      }];
    } else if (a.action === "check") {
      const cleared = !a.checked && a.group ? outChecks.map((c) => (c.itemId === a.itemId ? { ...c, checked: false } : c)) : outChecks;
      outChecks = [...cleared.filter((c) => !(c.itemId === a.itemId && c.memberId === meId)), { itemId: a.itemId, memberId: meId, checked: a.checked }];
    }
  });
  return { items: outItems, checks: outChecks };
}
