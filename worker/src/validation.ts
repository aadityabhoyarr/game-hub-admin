export const MAX_PAYLOAD_BYTES = 65_536;
export const MAX_EVENTS_PER_CALL = 50;
export const MAX_PARAMS_PER_EVENT = 25;
export const MAX_STRING_LEN = 100;
export const MAX_KEY_LEN = 40;
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_CALLS = 30;
export const EVENT_TTL_DAYS = 60;

export type ParamPrimitive = string | number | boolean;

export type CanonicalErrorCode =
  | "invalid-argument"
  | "failed-precondition"
  | "unauthenticated"
  | "permission-denied"
  | "not-found"
  | "resource-exhausted"
  | "internal";

export interface SanitizedEvent {
  name: string;
  safeKey: string;
  tsMs: number;
  params: Record<string, ParamPrimitive>;
}

export interface NormalizedDevice {
  model: string;
  os: string;
  osVersion: string;
  tier: "low" | "mid" | "high";
  language: string;
}

export interface NormalizedLabels {
  ltv_bucket: string;
  ad_tier: string;
  skill_tier: string;
  frustration: string;
  churn_risk: string;
  country_tier: string;
  device_tier: string;
  install_src: string;
}

export interface NormalizedProfile {
  sessionIndex: number;
  daysSinceInstall: number;
  abVariant: string;
  labels: NormalizedLabels;
  totals: Record<string, number>;
}

export interface NormalizedHeartbeat {
  level: number | null;
  screen: string;
}

export interface NormalizedIngestPayload {
  gameId: string;
  consent: true;
  sessionId: string;
  appVersion: string;
  device: NormalizedDevice;
  profile: NormalizedProfile;
  heartbeat: NormalizedHeartbeat | null;
  events: SanitizedEvent[];
}

export class ApiError extends Error {
  public readonly code: CanonicalErrorCode;
  public readonly httpStatus: number;

  constructor(code: CanonicalErrorCode, message: string, httpStatus?: number) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus ?? mapCodeToHttpStatus(code);
  }
}

export function mapCodeToHttpStatus(code: CanonicalErrorCode): number {
  switch (code) {
    case "invalid-argument":
    case "failed-precondition":
      return 400;
    case "unauthenticated":
      return 401;
    case "permission-denied":
      return 403;
    case "not-found":
      return 404;
    case "resource-exhausted":
      return 429;
    default:
      return 500;
  }
}

export function mapCodeToCallableStatus(code: CanonicalErrorCode): string {
  return code.toUpperCase().replace(/-/g, "_");
}

const BANNED_PII_KEYS = new Set([
  "ip",
  "raw_ip",
  "rawip",
  "client_ip",
  "clientip",
  "gaid",
  "ad_id",
  "adid",
  "idfa",
  "advertising_id",
  "advertisingid",
  "email",
  "user_email",
  "phone",
  "device_id",
  "deviceid",
  "android_id",
  "imei",
]);

const ALLOWED_LABEL_KEYS: Array<keyof NormalizedLabels> = [
  "ltv_bucket",
  "ad_tier",
  "skill_tier",
  "frustration",
  "churn_risk",
  "country_tier",
  "device_tier",
  "install_src",
];

const UTF8_ENCODER = new TextEncoder();

export function truncateString(value: unknown, maxLen: number = MAX_STRING_LEN): string {
  if (typeof value !== "string") {
    return "";
  }
  const trimmed = value.trim();
  return trimmed.length <= maxLen ? trimmed : trimmed.slice(0, maxLen);
}

export function roundCoord(coord: unknown): number | null {
  if (typeof coord !== "number" || !Number.isFinite(coord)) {
    return null;
  }
  return Math.round(coord * 100) / 100;
}

export function sanitizeFieldKey(key: string): string {
  const truncated = truncateString(key, MAX_KEY_LEN);
  return truncated.replace(/[^a-zA-Z0-9_]/g, "_");
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Unwraps Firebase Callable SDK JSON (`{ data: ... }`) and decodes proto Int64Value / UInt64Value
 * wrappers sent by Firebase Unity SDK (`FunctionsSerializer.WrapLong`).
 */
export function unwrapCallableEnvelope(rawBody: unknown): { payload: unknown; isCallable: boolean } {
  if (isPlainObject(rawBody) && Object.prototype.hasOwnProperty.call(rawBody, "data")) {
    const keys = Object.keys(rawBody);
    if (keys.length === 1) {
      return {
        payload: decodeCallableValue(rawBody.data),
        isCallable: true,
      };
    }
  }
  return { payload: rawBody, isCallable: false };
}

function decodeCallableValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => decodeCallableValue(item));
  }
  if (!isPlainObject(value)) {
    return value;
  }

  const typeTag = value["@type"];
  if (
    (typeTag === "type.googleapis.com/google.protobuf.Int64Value" ||
      typeTag === "type.googleapis.com/google.protobuf.UInt64Value") &&
    typeof value.value === "string"
  ) {
    const parsed = Number(value.value);
    if (!Number.isFinite(parsed)) {
      throw new ApiError("invalid-argument", `Invalid Int64Value string: ${value.value}`);
    }
    return parsed;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = decodeCallableValue(v);
  }
  return out;
}

export function validateAndNormalizeIngestInput(rawData: unknown): NormalizedIngestPayload {
  if (!isPlainObject(rawData)) {
    throw new ApiError("invalid-argument", "Payload must be a JSON object.");
  }

  let serializedBytes = 0;
  try {
    serializedBytes = UTF8_ENCODER.encode(JSON.stringify(rawData)).length;
  } catch {
    throw new ApiError("invalid-argument", "Payload cannot be serialized.");
  }

  if (serializedBytes > MAX_PAYLOAD_BYTES) {
    throw new ApiError(
      "invalid-argument",
      `Payload exceeds ${MAX_PAYLOAD_BYTES} byte limit (${serializedBytes} bytes).`
    );
  }

  if (rawData.consent !== true) {
    throw new ApiError(
      "failed-precondition",
      "Explicit consent === true is required before ingesting telemetry."
    );
  }

  const gameId = typeof rawData.gameId === "string" ? rawData.gameId.trim() : "";
  if (!/^[a-z0-9_-]{2,64}$/.test(gameId)) {
    throw new ApiError("invalid-argument", "Invalid or missing gameId.");
  }

  const sessionId = truncateString(rawData.sessionId, MAX_STRING_LEN) || "s_unknown";
  const appVersion = truncateString(rawData.appVersion, 32) || "0.0.0";

  const rawDevice = isPlainObject(rawData.device) ? rawData.device : {};
  const rawTier = typeof rawDevice.tier === "string" ? rawDevice.tier.toLowerCase() : "mid";
  const tier: "low" | "mid" | "high" =
    rawTier === "low" || rawTier === "high" ? rawTier : "mid";

  const device: NormalizedDevice = {
    model: truncateString(rawDevice.model, MAX_STRING_LEN) || "Unknown",
    os: truncateString(rawDevice.os, 32) || "Unknown",
    osVersion: truncateString(rawDevice.osVersion, 32) || "",
    tier,
    language: truncateString(rawDevice.language, 16) || "en",
  };

  const rawProfile = isPlainObject(rawData.profile) ? rawData.profile : {};
  const rawLabels = isPlainObject(rawProfile.labels) ? rawProfile.labels : {};
  const labels: NormalizedLabels = {
    ltv_bucket: "B0",
    ad_tier: "none",
    skill_tier: "novice",
    frustration: "none",
    churn_risk: "low",
    country_tier: "T2",
    device_tier: tier,
    install_src: "organic",
  };

  for (const labelKey of ALLOWED_LABEL_KEYS) {
    const val = rawLabels[labelKey];
    if (typeof val === "string" && val.trim().length > 0) {
      labels[labelKey] = truncateString(val, 36);
    }
  }

  const rawTotals = isPlainObject(rawProfile.totals) ? rawProfile.totals : {};
  const totals: Record<string, number> = {};
  let totalKeys = 0;
  for (const [k, v] of Object.entries(rawTotals)) {
    if (totalKeys >= 25) break;
    if (BANNED_PII_KEYS.has(k.toLowerCase())) continue;
    if (typeof v === "number" && Number.isFinite(v)) {
      const cleanK = sanitizeFieldKey(k);
      if (cleanK) {
        totals[cleanK] = v;
        totalKeys++;
      }
    }
  }

  const profile: NormalizedProfile = {
    sessionIndex: toNonNegativeInt(rawProfile.sessionIndex, 1),
    daysSinceInstall: toNonNegativeInt(rawProfile.daysSinceInstall, 0),
    abVariant: truncateString(rawProfile.abVariant, MAX_STRING_LEN) || "control",
    labels,
    totals,
  };

  let heartbeat: NormalizedHeartbeat | null = null;
  if (rawData.heartbeat !== undefined && rawData.heartbeat !== null) {
    if (!isPlainObject(rawData.heartbeat)) {
      throw new ApiError("invalid-argument", "heartbeat must be an object.");
    }
    const levelVal =
      typeof rawData.heartbeat.level === "number" && Number.isFinite(rawData.heartbeat.level)
        ? Math.max(0, Math.floor(rawData.heartbeat.level))
        : null;
    heartbeat = {
      level: levelVal,
      screen: truncateString(rawData.heartbeat.screen, MAX_STRING_LEN) || "unknown",
    };
  }

  const rawEvents = rawData.events;
  let events: SanitizedEvent[] = [];
  if (rawEvents !== undefined) {
    if (!Array.isArray(rawEvents)) {
      throw new ApiError("invalid-argument", "events must be an array.");
    }
    if (rawEvents.length > MAX_EVENTS_PER_CALL) {
      throw new ApiError(
        "invalid-argument",
        `Too many events (${rawEvents.length}); maximum is ${MAX_EVENTS_PER_CALL}.`
      );
    }
    events = rawEvents.map((ev, index) => normalizeSingleEvent(ev, index));
  }

  return {
    gameId,
    consent: true,
    sessionId,
    appVersion,
    device,
    profile,
    heartbeat,
    events,
  };
}

function normalizeSingleEvent(rawEvent: unknown, index: number): SanitizedEvent {
  if (!isPlainObject(rawEvent)) {
    throw new ApiError("invalid-argument", `Event at index ${index} must be an object.`);
  }

  const name = truncateString(rawEvent.name, MAX_KEY_LEN);
  if (!name || !/^[a-zA-Z0-9_.-]{1,40}$/.test(name)) {
    throw new ApiError("invalid-argument", `Invalid event name at index ${index}.`);
  }

  const tsMs =
    typeof rawEvent.tsMs === "number" && Number.isFinite(rawEvent.tsMs)
      ? Math.floor(rawEvent.tsMs)
      : Date.now();

  const rawParams = rawEvent.params ?? {};
  if (!isPlainObject(rawParams)) {
    throw new ApiError("invalid-argument", `params at event index ${index} must be an object.`);
  }

  const entries = Object.entries(rawParams);
  if (entries.length > MAX_PARAMS_PER_EVENT) {
    throw new ApiError(
      "invalid-argument",
      `Event "${name}" has ${entries.length} params; maximum is ${MAX_PARAMS_PER_EVENT}.`
    );
  }

  const params: Record<string, ParamPrimitive> = {};
  for (const [k, v] of entries) {
    const cleanKey = sanitizeFieldKey(k);
    if (!cleanKey || BANNED_PII_KEYS.has(cleanKey.toLowerCase())) {
      continue;
    }

    if (typeof v === "string") {
      params[cleanKey] = truncateString(v, MAX_STRING_LEN);
    } else if (typeof v === "number") {
      if (!Number.isFinite(v)) {
        throw new ApiError("invalid-argument", `Non-finite numeric param "${cleanKey}" in event "${name}".`);
      }
      params[cleanKey] = v;
    } else if (typeof v === "boolean") {
      params[cleanKey] = v;
    } else {
      throw new ApiError(
        "invalid-argument",
        `Param "${cleanKey}" in event "${name}" must be string, number, or boolean.`
      );
    }
  }

  return {
    name,
    safeKey: sanitizeFieldKey(name) || "unknown_event",
    tsMs,
    params,
  };
}

function toNonNegativeInt(val: unknown, fallback: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) {
    return fallback;
  }
  return Math.max(0, Math.floor(val));
}
