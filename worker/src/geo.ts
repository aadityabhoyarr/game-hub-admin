import { roundCoord, truncateString } from "./validation";

export interface GeoInfo {
  country: string;
  region: string;
  city: string;
  approxLat: number | null;
  approxLng: number | null;
}

export interface CfGeoLike {
  country?: unknown;
  region?: unknown;
  city?: unknown;
  latitude?: unknown;
  longitude?: unknown;
}

function parseCoord(val: unknown): number | null {
  if (typeof val === "number") {
    return roundCoord(val);
  }
  if (typeof val === "string" && val.trim().length > 0) {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? roundCoord(parsed) : null;
  }
  return null;
}

/**
 * Resolves coarse city-level geolocation from Cloudflare's edge `request.cf` metadata.
 * Raw IP addresses are never inspected, logged, or stored. Coordinates are rounded to
 * 2 decimals (~1.1 km) for privacy.
 */
export function resolveGeoFromCf(cf?: CfGeoLike | null): GeoInfo {
  if (!cf) {
    return { country: "ZZ", region: "", city: "Unknown", approxLat: null, approxLng: null };
  }

  const rawCountry = typeof cf.country === "string" ? cf.country.trim().toUpperCase() : "";
  const country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : "ZZ";
  const region = truncateString(cf.region, 100);
  const city = truncateString(cf.city, 100) || "Unknown";

  return {
    country,
    region,
    city,
    approxLat: parseCoord(cf.latitude),
    approxLng: parseCoord(cf.longitude),
  };
}
