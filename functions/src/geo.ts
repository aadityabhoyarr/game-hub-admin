import geoip from "geoip-lite";
import { roundCoord, truncateString } from "./validation";

export interface GeoInfo {
  country: string;
  region: string;
  city: string;
  approxLat: number | null;
  approxLng: number | null;
}

export interface LookupResult {
  country?: string;
  region?: string;
  city?: string;
  ll?: [number, number];
}

export type GeoLookupFn = (ip: string) => LookupResult | null;

export interface RequestWithHeaders {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
}

/**
 * Extracts caller IP transiently in memory for server-side geo resolution.
 * Never store or log the returned string.
 */
export function extractTransientIp(rawRequest?: RequestWithHeaders): string | null {
  if (!rawRequest) {
    return null;
  }

  const xff = rawRequest.headers?.["x-forwarded-for"];
  let candidate: string | undefined;

  if (typeof xff === "string" && xff.trim().length > 0) {
    candidate = xff.split(",")[0]?.trim();
  } else if (Array.isArray(xff) && xff.length > 0) {
    candidate = xff[0]?.split(",")[0]?.trim();
  }

  if (!candidate && typeof rawRequest.ip === "string") {
    candidate = rawRequest.ip.trim();
  }

  if (!candidate) {
    return null;
  }

  if (candidate.startsWith("::ffff:")) {
    candidate = candidate.slice(7);
  }

  return candidate;
}

export function resolveApproxLocation(
  rawRequest?: RequestWithHeaders,
  lookupFn: GeoLookupFn = (ip) => geoip.lookup(ip)
): GeoInfo {
  const ip = extractTransientIp(rawRequest);
  if (!ip) {
    return emptyGeo();
  }

  const match = lookupFn(ip);
  if (!match) {
    return emptyGeo();
  }

  const lat = Array.isArray(match.ll) ? roundCoord(match.ll[0]) : null;
  const lng = Array.isArray(match.ll) ? roundCoord(match.ll[1]) : null;

  return {
    country: truncateString(match.country, 8).toUpperCase() || "ZZ",
    region: truncateString(match.region, 64),
    city: truncateString(match.city, 64) || "Unknown",
    approxLat: lat,
    approxLng: lng,
  };
}

function emptyGeo(): GeoInfo {
  return {
    country: "ZZ",
    region: "",
    city: "Unknown",
    approxLat: null,
    approxLng: null,
  };
}
