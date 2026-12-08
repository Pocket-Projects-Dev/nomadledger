/**
 * Finding real-world places (with signal): OpenStreetMap's free search (Nominatim), through the
 * app's server. Its rules: say who we are, at most one request a second, no search-as-you-type;
 * so results are cached and requests are spaced. No API key, nothing to pay.
 */
export type PlaceResult = { name: string; address: string; lat: number; lng: number; kind: string };

const CACHE = new Map<string, { at: number; data: PlaceResult[] }>();
const DAY = 86_400_000;
let next = 0;

export function placesQuery(q: string, near: { lat: number; lng: number } | null): URL {
  // NL_PLACES_URL: only for running the app's tests offline; production uses OpenStreetMap.
  const u = new URL((typeof process !== "undefined" && process.env.NL_PLACES_URL) || "https://nominatim.openstreetmap.org/search");
  u.searchParams.set("format", "jsonv2");
  u.searchParams.set("q", q);
  u.searchParams.set("limit", "8");
  u.searchParams.set("accept-language", "en");
  if (near) {
    // Prefer results around the trip, but still find things elsewhere.
    const d = 1.5;
    u.searchParams.set("viewbox", [near.lng - d, near.lat + d, near.lng + d, near.lat - d].map((n) => n.toFixed(4)).join(","));
  }
  return u;
}

export function parsePlaces(json: unknown): PlaceResult[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((r: Record<string, unknown>) => {
    const lat = Number(r.lat), lng = Number(r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    const full = String(r.display_name ?? "");
    const name = String(r.name || full.split(",")[0] || "").trim();
    if (!name) return [];
    const address = full.split(",").map((s) => s.trim()).filter((s, i) => !(i === 0 && s === name)).slice(0, 4).join(", ");
    const kind = String(r.type ?? r.category ?? "").replace(/_/g, " ");
    return [{ name: name.slice(0, 120), address: address.slice(0, 200), lat: Math.round(lat * 1e7) / 1e7, lng: Math.round(lng * 1e7) / 1e7, kind }];
  });
}

export async function searchPlaces(
  rawQ: string, near: { lat: number; lng: number } | null,
  fetchImpl: typeof fetch = fetch, now: () => number = Date.now,
): Promise<{ ok: true; results: PlaceResult[] } | { ok: false; error: string }> {
  const q = rawQ.replace(/\s+/g, " ").trim().slice(0, 100);
  if (q.length < 2) return { ok: true, results: [] };
  const key = `${q.toLowerCase()}|${near ? `${near.lat.toFixed(1)},${near.lng.toFixed(1)}` : ""}`;
  const hit = CACHE.get(key);
  if (hit && now() - hit.at < DAY) return { ok: true, results: hit.data };
  const wait = next - now();
  next = Math.max(now(), next) + 1100;
  if (wait > 4000) return { ok: false, error: "Lots of searches right now. Try again in a few seconds." };
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  try {
    const res = await fetchImpl(placesQuery(q, near), {
      headers: { "user-agent": "NomadLedger/9 (personal trip planner; contact via GitHub Pocket-Projects-Dev)", accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { ok: false, error: res.status === 429 ? "Map search is busy. Try again in a minute." : "Map search isn't answering. Try again later." };
    const data = parsePlaces(await res.json());
    if (CACHE.size > 500) CACHE.delete(CACHE.keys().next().value!);
    CACHE.set(key, { at: now(), data });
    return { ok: true, results: data };
  } catch {
    return { ok: false, error: "Couldn't reach map search. Check your signal." };
  }
}

export const nearFrom = (lat: string | null, lng: string | null) => {
  const a = Number(lat), b = Number(lng);
  return lat && lng && Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 ? { lat: a, lng: b } : null;
};
