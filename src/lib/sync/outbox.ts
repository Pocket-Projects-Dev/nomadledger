/**
 * Pure outbox rules (no IndexedDB here, so they are unit-tested).
 * The outbox keeps at most ONE record per entity: later edits replace the
 * pending payload but keep the version the server last confirmed.
 */

export type OutboxStatus = "pending" | "conflict" | "rejected";

export type OutboxRecord = {
  entityKey: string; // `${entity}:${entityId}` — primary key
  opId: string;
  entity: "trip" | "member" | "expense" | "settlement" | "claim" | "wallet" | "topup" | "planitem" | "plancheck";
  entityId: string;
  tripId: string;
  baseVersion: number;
  deleted: boolean;
  data: unknown;
  createdAt: string; // first queued — keeps creation order (trip before its expenses)
  updatedAt: string;
  status: OutboxStatus;
  attempts: number;
  lastError: string | null;
};

export const entityKeyOf = (entity: string, id: string) => `${entity}:${id}`;

export function coalesce(
  existing: OutboxRecord | undefined,
  incoming: Omit<OutboxRecord, "entityKey" | "createdAt" | "updatedAt" | "status" | "attempts" | "lastError">,
  now: string,
): OutboxRecord {
  if (!existing) {
    return {
      ...incoming,
      entityKey: entityKeyOf(incoming.entity, incoming.entityId),
      createdAt: now,
      updatedAt: now,
      status: "pending",
      attempts: 0,
      lastError: null,
    };
  }
  return {
    ...existing,
    opId: incoming.opId, // new id: the old one may already have reached the server
    data: incoming.data,
    deleted: incoming.deleted,
    updatedAt: now,
    // An unresolved conflict stays a conflict until the owner picks a version.
    status: existing.status === "conflict" ? "conflict" : "pending",
    lastError: existing.status === "conflict" ? existing.lastError : null,
  };
}

/** What to do with the current outbox record after the server applied `appliedOpId`. */
export function afterApplied(current: OutboxRecord | undefined, appliedOpId: string, newVersion: number): "delete" | OutboxRecord | null {
  if (!current) return null;
  if (current.opId === appliedOpId) return "delete";
  // Edited again while the request was in flight: keep it, rebased on the new server version.
  return { ...current, baseVersion: newVersion };
}

/** Retry delay in ms: 2s, 4s, 8s … capped at 5 minutes. */
export function backoffDelay(attempt: number): number {
  return Math.min(2000 * 2 ** Math.max(0, attempt), 300_000);
}

/**
 * Did an older version of the app mark this change "not accepted" for a reason that was really
 * temporary (database not set up yet, project paused, a person or trip not synced yet)?
 * Those are requeued automatically on start instead of waiting for you to tap "Try again".
 */
export function isTransientError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /schema cache|could not find the function|does not exist|trip not found on the server yet|someone who isn't in this trip|between two people in this trip|foreign key|fetch failed|network|timeout|could not apply change|ECONN|paused/i.test(message);
}
