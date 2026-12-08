/** Distances, directions and a simple map projection for the offline pin map. No network needed. */
export type LatLng = { lat: number; lng: number };
const R = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceKm(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "N", "NE", … : which way b is from a. */
export function compass(a: LatLng, b: LatLng): string {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(deg / 45) % 8];
}

export const kmText = (km: number) => (km < 1 ? `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m` : km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`);

/** Fits points into a w×h box (with padding), keeping real proportions. */
export function fitProjection(points: LatLng[], w: number, h: number, pad = 28) {
  const lat0 = points.length ? points.reduce((s, p) => s + p.lat, 0) / points.length : 0;
  const k = Math.cos(rad(lat0));
  const xs = points.map((p) => p.lng * k), ys = points.map((p) => -p.lat);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const spanX = Math.max(maxX - minX, 0.004), spanY = Math.max(maxY - minY, 0.004);
  const scale = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY);
  const ox = (w - spanX * scale) / 2 - (minX - (spanX - (maxX - minX)) / 2) * scale;
  const oy = (h - spanY * scale) / 2 - (minY - (spanY - (maxY - minY)) / 2) * scale;
  const kmPerPx = (R * Math.PI) / 180 / scale; // one degree of (scaled) longitude ≈ 111 km
  return { x: (p: LatLng) => p.lng * k * scale + ox, y: (p: LatLng) => -p.lat * scale + oy, kmPerPx };
}

/** A round scale-bar length (km) that fits in about maxPx. */
export function scaleBar(kmPerPx: number, maxPx = 110): { km: number; px: number } {
  const target = kmPerPx * maxPx;
  const steps = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200];
  const km = steps.filter((s) => s <= target).pop() ?? steps[0];
  return { km, px: km / kmPerPx };
}
