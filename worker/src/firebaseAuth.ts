import { ApiError } from "./validation";

const SECURE_TOKEN_JWK_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const DEFAULT_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const FIRESTORE_SCOPE = "https://www.googleapis.com/auth/datastore";

export interface VerifiedFirebaseUser {
  uid: string;
  admin: boolean;
}

interface JwkEntry {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  n: string;
  e: string;
}

interface ServiceAccountKey {
  project_id?: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

let cachedJwks: { keysByKid: Map<string, CryptoKey>; expiresAtMs: number; fetchedAtMs: number } | null = null;
let cachedSigningKey: { pem: string; cryptoKey: CryptoKey } | null = null;
let cachedAccessToken: { token: string; expiresAtMs: number; clientEmail: string } | null = null;
let accessTokenInFlight: Promise<string> | null = null;

function base64UrlToUint8Array(b64u: string): Uint8Array {
  const padded = b64u.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64u.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function encodeJsonBase64Url(obj: unknown): string {
  const utf8 = new TextEncoder().encode(JSON.stringify(obj));
  return uint8ArrayToBase64Url(utf8);
}

function parseJsonFromBase64Url<T>(b64u: string): T {
  const bytes = base64UrlToUint8Array(b64u);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

function parseMaxAgeMs(cacheControl: string | null): number {
  if (!cacheControl) return 3_600_000;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) return 3_600_000;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds > 60 ? seconds * 1000 : 3_600_000;
}

async function fetchSecureTokenJwks(fetchImpl: typeof fetch, nowMs: number, forceRefresh: boolean): Promise<Map<string, CryptoKey>> {
  if (!forceRefresh && cachedJwks && nowMs < cachedJwks.expiresAtMs) {
    return cachedJwks.keysByKid;
  }

  const res = await fetchImpl(SECURE_TOKEN_JWK_URL);
  if (!res.ok) {
    if (cachedJwks) {
      return cachedJwks.keysByKid;
    }
    throw new ApiError("internal", "Unable to fetch Firebase Auth public keys.");
  }

  const body = (await res.json()) as { keys?: JwkEntry[] };
  const keysByKid = new Map<string, CryptoKey>();
  for (const jwk of body.keys ?? []) {
    if (jwk.kty === "RSA" && jwk.kid && jwk.n && jwk.e) {
      const cryptoKey = await crypto.subtle.importKey(
        "jwk",
        jwk as JsonWebKey,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"]
      );
      keysByKid.set(jwk.kid, cryptoKey);
    }
  }

  const maxAgeMs = parseMaxAgeMs(res.headers.get("cache-control"));
  cachedJwks = { keysByKid, expiresAtMs: nowMs + maxAgeMs, fetchedAtMs: nowMs };
  return keysByKid;
}

/**
 * Verifies a Firebase Auth ID token using RS256 and Google's securetoken JWK set.
 */
export async function verifyFirebaseIdToken(
  authHeader: string | null,
  projectId: string,
  fetchImpl: typeof fetch = fetch,
  nowMs: number = Date.now()
): Promise<VerifiedFirebaseUser> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new ApiError("unauthenticated", "Missing Bearer Firebase ID token.");
  }

  const token = authHeader.slice("Bearer ".length).trim();
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new ApiError("unauthenticated", "Malformed Firebase ID token.");
  }

  let header: { alg?: string; kid?: string };
  let claims: {
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    admin?: unknown;
  };
  try {
    header = parseJsonFromBase64Url(parts[0]);
    claims = parseJsonFromBase64Url(parts[1]);
  } catch {
    throw new ApiError("unauthenticated", "Unparseable Firebase ID token.");
  }

  if (header.alg !== "RS256" || !header.kid) {
    throw new ApiError("unauthenticated", "Unsupported Firebase ID token algorithm or missing kid.");
  }

  const nowSec = Math.floor(nowMs / 1000);
  const expectedIss = `https://securetoken.google.com/${projectId}`;

  if (claims.iss !== expectedIss || claims.aud !== projectId) {
    throw new ApiError("unauthenticated", "Firebase ID token project mismatch.");
  }
  if (typeof claims.sub !== "string" || claims.sub.length === 0 || claims.sub.length > 128) {
    throw new ApiError("unauthenticated", "Firebase ID token missing valid uid subject.");
  }
  if (typeof claims.exp !== "number" || claims.exp <= nowSec - 60) {
    throw new ApiError("unauthenticated", "Firebase ID token has expired.");
  }
  if (typeof claims.iat !== "number" || claims.iat > nowSec + 300) {
    throw new ApiError("unauthenticated", "Firebase ID token issued in the future.");
  }
  if (typeof claims.auth_time === "number" && claims.auth_time > nowSec + 300) {
    throw new ApiError("unauthenticated", "Firebase ID token auth_time invalid.");
  }

  let keysByKid = await fetchSecureTokenJwks(fetchImpl, nowMs, false);
  let key = keysByKid.get(header.kid);
  if (!key && (!cachedJwks || nowMs - cachedJwks.fetchedAtMs > 10_000)) {
    keysByKid = await fetchSecureTokenJwks(fetchImpl, nowMs, true);
    key = keysByKid.get(header.kid);
  }
  if (!key) {
    throw new ApiError("unauthenticated", "Firebase ID token signing key not recognized.");
  }

  const signedBytes = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const sigBytes = base64UrlToUint8Array(parts[2]);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    sigBytes as BufferSource,
    signedBytes as BufferSource
  );
  if (!valid) {
    throw new ApiError("unauthenticated", "Firebase ID token signature invalid.");
  }

  return {
    uid: claims.sub,
    admin: claims.admin === true,
  };
}

function pemToPkcs8ArrayBuffer(pem: string): ArrayBuffer {
  const stripped = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(stripped);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

async function importServiceAccountSigningKey(privateKeyPem: string): Promise<CryptoKey> {
  const normalized = privateKeyPem.replace(/\\n/g, "\n");
  if (cachedSigningKey && cachedSigningKey.pem === normalized) {
    return cachedSigningKey.cryptoKey;
  }
  const keyBuffer = pemToPkcs8ArrayBuffer(normalized);
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    keyBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  cachedSigningKey = { pem: normalized, cryptoKey };
  return cryptoKey;
}

/**
 * Mints and caches a short-lived Google OAuth2 access token from a Firebase service-account JSON secret
 * (`FIREBASE_SERVICE_ACCOUNT_JSON` Worker secret) for Firestore REST API writes.
 */
export async function getFirestoreAccessToken(
  serviceAccountJson: string,
  fetchImpl: typeof fetch = fetch,
  nowMs: number = Date.now()
): Promise<string> {
  if (!serviceAccountJson || !serviceAccountJson.trim()) {
    throw new ApiError("internal", "Worker secret FIREBASE_SERVICE_ACCOUNT_JSON is not configured.");
  }

  let sa: ServiceAccountKey;
  try {
    sa = JSON.parse(serviceAccountJson) as ServiceAccountKey;
  } catch {
    throw new ApiError("internal", "FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.");
  }

  if (!sa.client_email || !sa.private_key) {
    throw new ApiError("internal", "Service account secret missing client_email or private_key.");
  }

  if (
    cachedAccessToken &&
    cachedAccessToken.clientEmail === sa.client_email &&
    nowMs < cachedAccessToken.expiresAtMs
  ) {
    return cachedAccessToken.token;
  }

  if (accessTokenInFlight) {
    return accessTokenInFlight;
  }

  accessTokenInFlight = (async () => {
    const tokenUri = sa.token_uri || DEFAULT_OAUTH_TOKEN_URL;
    const nowSec = Math.floor(nowMs / 1000);
    const signingInput =
      `${encodeJsonBase64Url({ alg: "RS256", typ: "JWT" })}.` +
      `${encodeJsonBase64Url({
        iss: sa.client_email,
        scope: FIRESTORE_SCOPE,
        aud: tokenUri,
        iat: nowSec,
        exp: nowSec + 3600,
      })}`;

    const cryptoKey = await importServiceAccountSigningKey(sa.private_key);
    const sigBuf = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      cryptoKey,
      new TextEncoder().encode(signingInput) as BufferSource
    );
    const assertion = `${signingInput}.${uint8ArrayToBase64Url(new Uint8Array(sigBuf))}`;

    const res = await fetchImpl(tokenUri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`,
    });

    if (!res.ok) {
      throw new ApiError("internal", `Google OAuth token exchange failed (${res.status}).`);
    }

    const tokenRes = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!tokenRes.access_token) {
      throw new ApiError("internal", "Google OAuth token response missing access_token.");
    }

    const expiresInSec = typeof tokenRes.expires_in === "number" ? tokenRes.expires_in : 3600;
    cachedAccessToken = {
      token: tokenRes.access_token,
      clientEmail: sa.client_email,
      expiresAtMs: nowMs + Math.max(60, expiresInSec - 120) * 1000,
    };
    return tokenRes.access_token;
  })();

  try {
    return await accessTokenInFlight;
  } finally {
    accessTokenInFlight = null;
  }
}

export function clearAuthCachesForTests(): void {
  cachedJwks = null;
  cachedSigningKey = null;
  cachedAccessToken = null;
  accessTokenInFlight = null;
}
