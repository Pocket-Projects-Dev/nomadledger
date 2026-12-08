import { v5 as uuidv5 } from "uuid";

const NS = "6f0d7c1e-5b0a-4f1e-9a51-1e8c2a7d0b11";

/**
 * One tick per item per person, with the same id whether it was ticked in your app or on a
 * friend's page, so the two always land on the same record.
 */
export const planCheckId = (itemId: string, memberId: string) => uuidv5(`${itemId}:${memberId}`, NS);

export const mapsLink = (place: string, area?: string | null, country?: string | null) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([place, area, country].filter(Boolean).join(", "))}`;
