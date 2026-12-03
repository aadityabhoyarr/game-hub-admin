import { FieldValue, Firestore, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { GeoInfo, GeoLookupFn, RequestWithHeaders, resolveApproxLocation } from "./geo";
import {
  EVENT_TTL_DAYS,
  RATE_LIMIT_MAX_CALLS,
  RATE_LIMIT_WINDOW_MS,
  ValidationFailure,
  truncateString,
  validateAndNormalizeIngestInput,
} from "./validation";

export interface AuthContextLike {
  uid: string;
  token?: Record<string, unknown>;
}

export interface IngestDeps {
  db: Firestore;
  nowMs?: () => number;
  lookupGeo?: GeoLookupFn;
}

export function formatUtcDate(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export async function enforceRateLimit(
  db: Firestore,
  uid: string,
  nowMs: number
): Promise<void> {
  const rateRef = db.doc(`_rateLimits/${uid}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(rateRef);
    const data = snap.data() as { windowStartMs?: number; count?: number } | undefined;

    if (!data || typeof data.windowStartMs !== "number" || nowMs - data.windowStartMs >= RATE_LIMIT_WINDOW_MS) {
      tx.set(rateRef, {
        windowStartMs: nowMs,
        count: 1,
        updatedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    const currentCount = typeof data.count === "number" ? data.count : 0;
    if (currentCount >= RATE_LIMIT_MAX_CALLS) {
      throw new HttpsError(
        "resource-exhausted",
        `Rate limit exceeded (max ${RATE_LIMIT_MAX_CALLS} ingest calls per minute).`
      );
    }

    tx.update(rateRef, {
      count: currentCount + 1,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
}

export async function handleIngest(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  rawRequest: RequestWithHeaders | undefined,
  deps: IngestDeps
): Promise<{ acceptedEvents: number; dateKey: string; geo: GeoInfo }> {
  if (!auth?.uid) {
    throw new HttpsError("unauthenticated", "Anonymous Firebase Auth UID is required.");
  }

  let payload;
  try {
    payload = validateAndNormalizeIngestInput(rawData);
  } catch (err) {
    if (err instanceof ValidationFailure) {
      throw new HttpsError(err.code, err.message);
    }
    throw err;
  }

  const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
  const todayUtc = formatUtcDate(nowMs);
  const playerId = auth.uid;

  // Verify game exists and is enabled before mutating player/daily documents.
  const gameRef = deps.db.doc(`games/${payload.gameId}`);
  const gameSnap = await gameRef.get();
  if (!gameSnap.exists) {
    throw new HttpsError("not-found", `Game "${payload.gameId}" is not registered.`);
  }
  const gameData = gameSnap.data() as { enabled?: boolean } | undefined;
  if (gameData?.enabled !== true) {
    throw new HttpsError("failed-precondition", `Game "${payload.gameId}" is currently disabled.`);
  }

  await enforceRateLimit(deps.db, playerId, nowMs);

  const geo = resolveApproxLocation(rawRequest, deps.lookupGeo);
  const playerRef = deps.db.doc(`games/${payload.gameId}/players/${playerId}`);
  const presenceRef = deps.db.doc(`games/${payload.gameId}/presence/${playerId}`);
  const dailyRef = deps.db.doc(`games/${payload.gameId}/daily/${todayUtc}`);
  const eventsCol = deps.db.collection(`games/${payload.gameId}/events`);

  const playerSnap = await playerRef.get();
  const existingPlayer = playerSnap.exists
    ? (playerSnap.data() as { lastActiveDate?: string; sessionIndex?: number })
    : null;

  const isNewPlayer = !playerSnap.exists;
  const isNewDailyActive = isNewPlayer || existingPlayer?.lastActiveDate !== todayUtc;
  const prevSessionIndex = existingPlayer?.sessionIndex ?? 0;

  const batch = deps.db.batch();
  const nowTs = Timestamp.fromMillis(nowMs);
  const expireAtTs = Timestamp.fromMillis(nowMs + EVENT_TTL_DAYS * 86_400_000);

  const playerDoc: Record<string, unknown> = {
    playerId,
    gameId: payload.gameId,
    lastSeen: nowTs,
    lastActiveDate: todayUtc,
    country: geo.country,
    region: geo.region,
    city: geo.city,
    approxLat: geo.approxLat,
    approxLng: geo.approxLng,
    deviceModel: payload.device.model,
    os: payload.device.os,
    osVersion: payload.device.osVersion,
    deviceTier: payload.device.tier,
    language: payload.device.language,
    appVersion: payload.appVersion,
    sessionIndex: payload.profile.sessionIndex,
    daysSinceInstall: payload.profile.daysSinceInstall,
    abVariant: payload.profile.abVariant,
    labels: payload.profile.labels,
    totals: payload.profile.totals,
  };
  if (isNewPlayer) {
    playerDoc.firstSeen = nowTs;
  }

  batch.set(playerRef, playerDoc, { merge: true });

  const lastLevelFromEvents = extractLatestLevel(payload.events);
  const presenceLevel = payload.heartbeat?.level ?? lastLevelFromEvents ?? null;
  const presenceScreen = payload.heartbeat?.screen ?? (payload.events.length > 0 ? "playing" : "active");

  batch.set(
    presenceRef,
    {
      playerId,
      gameId: payload.gameId,
      lastSeen: nowTs,
      level: presenceLevel,
      screen: presenceScreen,
      country: geo.country,
      city: geo.city,
      approxLat: geo.approxLat,
      approxLng: geo.approxLng,
      deviceModel: payload.device.model,
      deviceTier: payload.device.tier,
    },
    { merge: true }
  );

  let sessionStartedInBatch = false;
  let sessionDurationSumDelta = 0;
  let sessionDurationCountDelta = 0;
  let adRevMicrosDelta = 0;
  const eventCountsDelta: Record<string, number> = {};

  for (const ev of payload.events) {
    const evRef = eventsCol.doc();
    batch.set(evRef, {
      ts: FieldValue.serverTimestamp(),
      clientTsMs: ev.tsMs,
      playerId,
      gameId: payload.gameId,
      sessionId: payload.sessionId,
      name: ev.name,
      params: ev.params,
      country: geo.country,
      city: geo.city,
      deviceModel: payload.device.model,
      expireAt: expireAtTs,
    });

    eventCountsDelta[ev.safeKey] = (eventCountsDelta[ev.safeKey] ?? 0) + 1;

    if (ev.name === "session_start" || ev.name === "session_summary") {
      sessionStartedInBatch = true;
    }

    if (ev.name === "session_summary" && typeof ev.params.session_len_s === "number") {
      const len = ev.params.session_len_s;
      if (len >= 0 && len < 86_400) {
        sessionDurationSumDelta += len;
        sessionDurationCountDelta += 1;
      }
    }

    if (ev.name === "ad_paid" && typeof ev.params.value === "number") {
      const micros = Math.round(ev.params.value * 1_000_000);
      if (micros > 0) {
        adRevMicrosDelta += micros;
      }
    }
  }

  const incrementSessions =
    sessionStartedInBatch || isNewPlayer || payload.profile.sessionIndex > prevSessionIndex;

  const dailyUpdate: Record<string, unknown> = {
    date: todayUtc,
    gameId: payload.gameId,
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (isNewPlayer) {
    dailyUpdate.newPlayers = FieldValue.increment(1);
  }
  if (isNewDailyActive) {
    dailyUpdate.activePlayers = FieldValue.increment(1);
    const countryKey = geo.country.replace(/[^A-Z0-9_]/g, "") || "ZZ";
    dailyUpdate[`byCountry.${countryKey}`] = FieldValue.increment(1);
  }
  if (incrementSessions) {
    dailyUpdate.sessions = FieldValue.increment(1);
  }
  if (adRevMicrosDelta > 0) {
    dailyUpdate.adRevMicros = FieldValue.increment(adRevMicrosDelta);
  }
  if (sessionDurationCountDelta > 0) {
    dailyUpdate.sessionDurationSumS = FieldValue.increment(sessionDurationSumDelta);
    dailyUpdate.sessionDurationCount = FieldValue.increment(sessionDurationCountDelta);
  }

  for (const [safeName, delta] of Object.entries(eventCountsDelta)) {
    dailyUpdate[`eventCounts.${safeName}`] = FieldValue.increment(delta);
  }

  batch.set(dailyRef, dailyUpdate, { merge: true });
  await batch.commit();

  return {
    acceptedEvents: payload.events.length,
    dateKey: todayUtc,
    geo,
  };
}

export async function handleDeletePlayer(
  rawData: unknown,
  auth: AuthContextLike | undefined,
  db: Firestore
): Promise<{ deletedDocs: number }> {
  if (!auth?.uid) {
    throw new HttpsError("unauthenticated", "Authentication is required.");
  }
  if (auth.token?.admin !== true) {
    throw new HttpsError("permission-denied", "Admin privileges required to delete player data.");
  }

  const data = rawData as { gameId?: unknown; playerId?: unknown } | undefined;
  const gameId = typeof data?.gameId === "string" ? data.gameId.trim() : "";
  const targetPlayerId = typeof data?.playerId === "string" ? truncateString(data.playerId, 128) : "";

  if (!/^[a-z0-9_-]{2,64}$/.test(gameId) || !targetPlayerId) {
    throw new HttpsError("invalid-argument", "Valid gameId and playerId are required.");
  }

  let deletedDocs = 0;

  // Delete player + presence doc in first batch.
  const firstBatch = db.batch();
  firstBatch.delete(db.doc(`games/${gameId}/players/${targetPlayerId}`));
  firstBatch.delete(db.doc(`games/${gameId}/presence/${targetPlayerId}`));
  await firstBatch.commit();
  deletedDocs += 2;

  // Delete player's event documents in <= 450 chunks.
  const eventsCol = db.collection(`games/${gameId}/events`);
  while (true) {
    const snap = await eventsCol
      .where("playerId", "==", targetPlayerId)
      .select()
      .limit(450)
      .get();

    if (snap.empty) {
      break;
    }

    const batch = db.batch();
    for (const doc of snap.docs) {
      batch.delete(doc.ref);
    }
    await batch.commit();
    deletedDocs += snap.size;

    if (snap.size < 450) {
      break;
    }
  }

  return { deletedDocs };
}

function extractLatestLevel(events: Array<{ params: Record<string, unknown> }>): number | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const lvl = events[i].params.level_id ?? events[i].params.level;
    if (typeof lvl === "number" && Number.isFinite(lvl)) {
      return Math.max(0, Math.floor(lvl));
    }
  }
  return null;
}
