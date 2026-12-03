import { getFirestoreAccessToken, verifyFirebaseIdToken } from "./firebaseAuth";
import { createFirestoreRestClient } from "./firestoreRest";
import { CfGeoLike } from "./geo";
import { handleDeletePlayer, handleIngest } from "./handlers";
import { ApiError, mapCodeToCallableStatus, unwrapCallableEnvelope } from "./validation";

export interface Env {
  FIREBASE_PROJECT_ID: string;
  FIREBASE_SERVICE_ACCOUNT_JSON: string;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Firebase-AppCheck, x-goog-api-key, x-goog-api-client, X-Firebase-AppId, X-Firebase-AppVersion",
  "Access-Control-Max-Age": "86400",
};

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function errorResponse(err: unknown, isCallable: boolean): Response {
  const apiErr =
    err instanceof ApiError
      ? err
      : new ApiError("internal", err instanceof Error ? err.message : "Internal Server Error");

  if (isCallable) {
    return jsonResponse(
      {
        error: {
          status: mapCodeToCallableStatus(apiErr.code),
          message: apiErr.message,
        },
      },
      apiErr.httpStatus
    );
  }

  return jsonResponse({ error: apiErr.code, message: apiErr.message }, apiErr.httpStatus);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "GET" && (path === "/" || path === "/health")) {
      return jsonResponse(
        {
          ok: true,
          service: "game-hub-ingest",
          mode: "cloudflare-worker-spark",
          projectId: env.FIREBASE_PROJECT_ID,
        },
        200
      );
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "method-not-allowed", message: "Use POST." }, 405);
    }

    let isCallable = false;
    try {
      const rawJson = await request.json().catch(() => null);
      const unwrapped = unwrapCallableEnvelope(rawJson);
      isCallable = unwrapped.isCallable;

      const projectId = (env.FIREBASE_PROJECT_ID || "").trim();
      if (!projectId) {
        throw new ApiError("internal", "FIREBASE_PROJECT_ID variable is missing.");
      }

      const auth = await verifyFirebaseIdToken(request.headers.get("Authorization"), projectId);
      const accessToken = await getFirestoreAccessToken(env.FIREBASE_SERVICE_ACCOUNT_JSON);
      const db = createFirestoreRestClient(projectId, accessToken);

      if (path === "/ingest" || path === "/") {
        const cfGeo = (request as Request & { cf?: CfGeoLike }).cf ?? null;
        const result = await handleIngest(unwrapped.payload, auth, cfGeo, { projectId, db });
        return jsonResponse(isCallable ? { result } : result, 200);
      }

      if (path === "/deletePlayer") {
        const result = await handleDeletePlayer(unwrapped.payload, auth, { projectId, db });
        return jsonResponse(isCallable ? { result } : result, 200);
      }

      throw new ApiError("not-found", `Unknown route: ${path}`);
    } catch (err) {
      return errorResponse(err, isCallable);
    }
  },
};
