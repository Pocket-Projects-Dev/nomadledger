import { distanceKm } from "./geo.ts";
import { routeLink, type Pin } from "./pins.ts";

/** Google Maps directions links take up to 9 stops between the start and the end. */
export const MAX_WAYPOINTS = 9;

/** Nearest place next, starting from the stay (or the first place). A simple, sensible day order, not the optimum. */
export function nearestOrder(start: Pin | null, pins: Pin[]): Pin[] {
  const left = [...pins];
  const out: Pin[] = [];
  let at = start ?? left.shift() ?? null;
  if (!start && at) out.push(at);
  while (at && left.length) {
    let best = 0;
    for (let i = 1; i < left.length; i++) if (distanceKm(at, left[i]) < distanceKm(at, left[best])) best = i;
    at = left.splice(best, 1)[0];
    out.push(at);
  }
  return out;
}

/**
 * One area's day out in Google Maps: from the stay through the pinned places, nearest first.
 * null when there's nothing to route (fewer than two points). stops = places included.
 */
export function areaRoute(stay: Pin | null, places: Pin[]): { href: string; stops: number; left: number } | null {
  const ordered = nearestOrder(stay, places);
  const room = MAX_WAYPOINTS + (stay ? 1 : 2); // places that fit: waypoints + the end (+ the start if no stay)
  const used = ordered.slice(0, room);
  const href = routeLink(stay ? [stay, ...used] : used);
  return href ? { href, stops: used.length, left: places.length - used.length } : null;
}
