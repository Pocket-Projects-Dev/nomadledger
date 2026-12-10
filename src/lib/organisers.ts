/**
 * "Me" on a trip (v15, F8). The owner is their trip's is_owner member; an organiser is the member
 * the owner picked for them. Every "You" label and "paid by me" default goes through here.
 */
import type { LocalMember, LocalTrip } from "./local/types.ts";

export type Organiser = { tripId: string; memberId: string; userId: string; addedAt: string };

/** Does this account own the trip? Trips made on this phone and not pulled back yet are ours. */
export function ownsTrip(trip: Pick<LocalTrip, "ownerId"> | undefined, userId: string | null | undefined): boolean {
  if (!trip) return false;
  return !trip.ownerId || !userId || trip.ownerId === userId;
}

/** The signed-in person's member id on this trip, or null if they have none. */
export function meOf(trip: Pick<LocalTrip, "id" | "ownerId"> | undefined, members: LocalMember[], userId: string | null | undefined, organisers: Organiser[]): string | null {
  if (!trip) return null;
  if (ownsTrip(trip, userId)) return members.find((m) => m.isOwner && !m.deleted)?.id ?? members.find((m) => m.isOwner)?.id ?? null;
  const row = organisers.find((o) => o.tripId === trip.id && o.userId === userId);
  return row && members.some((m) => m.id === row.memberId) ? row.memberId : null;
}

/** The trip owner's member (for "Organised by Kaarthik"). */
export const tripOwnerMember = (members: LocalMember[]) => members.find((m) => m.isOwner && !m.deleted) ?? members.find((m) => m.isOwner);

export type ViewMember = LocalMember & { isTripOwner: boolean };

/**
 * Members as the signed-in person sees them: `isOwner` means "this is me" (so every existing "You"
 * label and default follows), `isTripOwner` keeps the real flag. For display only: writes always
 * re-read members from the phone's database (see repo.ts), so this never reaches the server.
 */
export function asViewer(members: LocalMember[], meId: string | null): ViewMember[] {
  return members.map((m) => ({ ...m, isTripOwner: m.isOwner, isOwner: meId !== null && m.id === meId }));
}

/** "Kaarthik and you", "Kaarthik, Harish and you", "Kaarthik and Harish". */
export function organisedBy(ownerName: string, others: string[], includesYou: boolean): string {
  const names = [ownerName, ...others, ...(includesYou ? ["you"] : [])].filter(Boolean);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function organiserFromRow(r: { trip_id: string; member_id: string; user_id: string; added_at: string }): Organiser {
  return { tripId: String(r.trip_id), memberId: String(r.member_id), userId: String(r.user_id), addedAt: String(r.added_at) };
}

/**
 * Trips on this phone that the server no longer has for this account (v16.1):
 * "removed": someone else's trip you no longer organise; "deleted": a trip the server had
 * confirmed (version > 0) that is gone, e.g. deleted in Supabase. Trips made here and never
 * synced (version 0) are kept: they're still on their way up.
 */
export function lostTrips<T extends { id: string; ownerId?: string; version: number }>(trips: T[], visible: string[], userId: string): Array<{ trip: T; why: "removed" | "deleted" }> {
  const seen = new Set(visible);
  const out: Array<{ trip: T; why: "removed" | "deleted" }> = [];
  for (const t of trips) {
    if (seen.has(t.id)) continue;
    if (t.ownerId && t.ownerId !== userId) out.push({ trip: t, why: "removed" });
    else if (t.version > 0) out.push({ trip: t, why: "deleted" });
  }
  return out;
}
