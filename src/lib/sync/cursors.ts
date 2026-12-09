/**
 * Per-trip pull cursors (v15, migration 015).
 *
 * Every write to one trip takes that trip's owner lock before it gets a sync number, so within ONE
 * trip numbers follow commit order. Across trips of different owners they don't, which is why one
 * cursor for everything can skip a late commit on a phone that sees two owners' trips (an organiser).
 * All rows here come from one database snapshot (nl_pull), so a trip's committed rows up to the
 * highest number we got for it are all in hand.
 */

export type CursorMap = Record<string, number>;
type Row = Record<string, unknown>;

/** The trip a pulled row belongs to: trips rows are the trip; everything else has trip_id. */
export const tripOfRow = (row: Row): string => String(typeof row.trip_id === "string" ? row.trip_id : row.id);
const seqOf = (row: Row) => Number(row.server_seq);

/**
 * New cursors after one page. If any table came back full (hit the limit), rows above the lowest
 * "last row" of those tables may be missing for any trip, so a trip's cursor only moves up to that
 * point and the caller asks again (`more`). Trips no longer visible drop out; new ones start at 0.
 */
export function nextTripCursors(prev: CursorMap, visible: string[], tables: Row[][], limit: number): { cursors: CursorMap; more: boolean } {
  const full = tables.filter((t) => t.length >= limit && t.length > 0);
  const ceiling = full.length > 0 ? Math.min(...full.map((t) => seqOf(t[t.length - 1]))) : Infinity;
  const cursors: CursorMap = {};
  for (const id of visible) cursors[id] = Math.max(0, Number(prev[id] ?? 0) || 0);
  for (const t of tables) {
    for (const row of t) {
      const trip = tripOfRow(row);
      const seq = seqOf(row);
      if (!(trip in cursors) || !(seq <= ceiling)) continue;
      if (seq > cursors[trip]) cursors[trip] = seq;
    }
  }
  return { cursors, more: full.length > 0 };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "id:seq,id:seq" for the query string (short, no JSON escaping). */
export function encodeCursors(c: CursorMap): string {
  return Object.entries(c).filter(([id]) => UUID.test(id)).map(([id, n]) => `${id}:${Math.max(0, Math.trunc(Number(n) || 0))}`).join(",");
}

export function decodeCursors(s: string | null | undefined): CursorMap {
  const out: CursorMap = {};
  for (const part of (s ?? "").split(",").slice(0, 500)) {
    const [id, n] = part.split(":");
    const v = Number(n);
    if (id && UUID.test(id) && Number.isFinite(v) && v >= 0) out[id.toLowerCase()] = Math.trunc(v);
  }
  return out;
}

/**
 * First pull after updating to v15: every trip already on the phone was pulled with the single v14
 * cursor, when the phone only saw its own trips (one owner, one lock), so that cursor is right for
 * each of them. Trips not on the phone are left out and start at 0.
 */
export function seedTripCursors(tripIds: string[], globalCursor: number): CursorMap {
  return Object.fromEntries(tripIds.map((id) => [id, Math.max(0, globalCursor || 0)]));
}
