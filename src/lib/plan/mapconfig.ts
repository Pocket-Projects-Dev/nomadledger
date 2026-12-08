/**
 * Map settings, from Vercel's environment variables. NEXT_PUBLIC_ values are written into the app
 * when it's built, so changing one needs a redeploy (Vercel → Deployments → ⋯ → Redeploy).
 *
 * NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY  optional. A Maps Embed API key restricted to your website.
 * NEXT_PUBLIC_MAP_PROVIDER           optional. "osm" switches every map preview to OpenStreetMap.
 */
import { embedLink, type Pin } from "./pins.ts";

export const mapsKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY ?? "";
export const mapsProvider: "google" | "osm" = process.env.NEXT_PUBLIC_MAP_PROVIDER === "osm" ? "osm" : "google";

/** The map preview for a pin, with this deployment's settings. */
export const embedFor = (p: Pin, zoom?: number) => embedLink(p, { key: mapsKey, provider: mapsProvider, zoom });
