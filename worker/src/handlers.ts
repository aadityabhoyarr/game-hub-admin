import { VerifiedFirebaseUser } from "./firebaseAuth";
import {
  FieldTransform,
  FirestoreClient,
  FirestoreWrite,
  docResourceName,
  encodeFirestoreFields,
} from "./firestoreRest";
import { CfGeoLike, GeoInfo, resolveGeoFromCf } from "./geo";
import {
  ApiError,
  EVENT_TTL_DAYS,
  RATE_LIMIT_MAX_CALLS,
  RATE_LIMIT_WINDOW_MS,
  SanitizedEvent,
  truncateString,
  validateAndNormalizeIngestInput,
} from "./validation";

export interface HandlerDeps {
  projectId: string;
  db: FirestoreClient;
  nowMs?: () => number;
  uuid?: () => string;
  enableCache?: boolean;
}

interface GameCacheEntry {
  enabled: boolean;
  expiresAtMs: number;
}

interface RateBucket {
  windowStartMs: number;
  count: number;
}

const GAME_CACHE_TTL_MS = 120_000;
const gameEnabledCache = new Map<string, GameCacheEntry>();
const seenPlayerTodayCache = new Map<string, string>();
const rateLimitBuckets = new Map<string, RateBucket>();

export function clearHandlerCachesForTests(): void {
  gameEnabledCache.clear();
  seenPlayerTodayCache.clear();
  rateLimitBuckets.clear();
}

export function formatUtcDate(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function enforceInMemoryRateLimit(uid: string, nowMs: number): void {
  if (rateLimitBuckets.size > 10_000) {
    rateLimitBuckets.clear();
  }

  const bucket = rateLimitBuckets.get(uid);
  if (!bucket || nowMs - bucket.windowStartMs >= RATE_LIMIT_WINDOW_MS) {
    rateLimitBuckets.set(uid, { windowStartMs: nowMs, count: 1 });
    return;
  }

  if (bucket.count >= RATE_LIMIT_MAX_CALLS) {
    throw new ApiError(
      "resource-exhausted",
      `Rate limit exceeded (max ${RATE_LIMIT_MAX_CALLS} ingest calls per minute).`
    );
  }

  bucket.count += 1;
}

function extractLatestLevel(events: SanitizedEvent[]): number | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const lvl = events[i].params.level_id;
    if (typeof lvl === "number" && Number.isFinite(lvl) && lvl >= 0) {
      return Math.floor(lvl);
    }
  }
  return null;
}

async function assertGameEnabled(
  gameId: string,
  db: FirestoreClient,
  nowMs: number,
  useCache: boolean
): Promise<void> {
  if (useCache) {
    const cached = gameEnabledCache.get(gameId);
    if (cached && nowMs < cached.expiresAtMs) {
      if (!cached.enabled) {
        throw new ApiError("failed-precondition", `Game "${gameId}" is currently disabled.`);
      }
      return;
    }
  }

  const snap = await db.getDocument(`games/${gameId}`);
  if (!snap.exists || !snap.data) {
    throw new ApiError("not-found", `Game "${gameId}" is not registered.`);
  }

  const enabled = snap.data.enabled === true;
  if (useCache) {
    gameEnabledCache.set(gameId, { enabled, expiresAtMs: nowMs + GAME_CACHE_TTL_MS });
  }

  if (!enabled) {
    throw new ApiError("failed-precondition", `Game "${gameId}" is currently disabled.`);
  }
}

export async function handleIngest(
  rawData: unknown,
  auth: VerifiedFirebaseUser,
  cfGeo: CfGeoLike | null | undefined,
  deps: HandlerDeps
): Promise<{ acceptedEvents: number; dateKey: string; geo: GeoInfo }> {
  const payload = validateAndNormalizeIngestInput(rawData);
  const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
  const useCache = deps.enableCache !== false;
  const todayUtc = formatUtcDate(nowMs);
  const playerId = auth.uid;

  enforceInMemoryRateLimit(playerId, nowMs);
  await assertGameEnabled(payload.gameId, deps.db, nowMs, useCache);

  const geo = resolveGeoFromCf(cfGeo);
  const presencePath = `games/${payload.gameId}/presence/${playerId}`;
  const playerPath = `games/${payload.gameId}/players/${playerId}`;
  const dailyPath = `games/${payload.gameId}/daily/${todayUtc}`;

  const lastLevelFromEvents = extractLatestLevel(payload.events);
  const presenceLevel = payload.heartbeat?.level ?? lastLevelFromEvents ?? null;
  const presenceScreen = payload.heartbeat?.screen ?? (payload.events.length > 0 ? "playing" : "active");

  const presenceDocFields: Record<string, unknown> = {
    playerId,
    gameId: payload.gameId,
    level: presenceLevel,
    screen: presenceScreen,
    country: geo.country,
    city: geo.city,
    approxLat: geo.approxLat,
    approxLng: geo.approxLng,
    deviceModel: payload.device.model,
    deviceTier: payload.device.tier,
  };

  const presenceWrite: FirestoreWrite = {
    update: {
      name: docResourceName(deps.projectId, presencePath),
      fields: encodeFirestoreFields(presenceDocFields),
    },
    updateMask: {
      fieldPaths: Object.keys(presenceDocFields),
    },
    updateTransforms: [{ fieldPath: "lastSeen", setToServerValue: "REQUEST_TIME" }],
  };

  // Spark optimization: empty 60s foreground heartbeats after initial player registration today
  // update ONLY presence/{uid} (0 reads + 1 write) to preserve Spark daily quotas.
  const seenCacheKey = `${payload.gameId}:${playerId}`;
  if (useCache && payload.events.length === 0 && seenPlayerTodayCache.get(seenCacheKey) === todayUtc) {
    await deps.db.commitWrites([presenceWrite]);
    return { acceptedEvents: 0, dateKey: todayUtc, geo };
  }

  const playerSnap = await deps.db.getDocument(playerPath);
  const existingPlayer = playerSnap.exists ? playerSnap.data : null;
  const isNewPlayer = !playerSnap.exists;
  const prevActiveDate = typeof existingPlayer?.lastActiveDate === "string" ? existingPlayer.lastActiveDate : "";
  const isNewDailyActive = isNewPlayer || prevActiveDate !== todayUtc;
  const prevSessionIndex =
    typeof existingPlayer?.sessionIndex === "number" ? existingPlayer.sessionIndex : 0;

  if (useCache) {
    if (seenPlayerTodayCache.size > 20_000) {
      seenPlayerTodayCache.clear();
    }
    seenPlayerTodayCache.set(seenCacheKey, todayUtc);
  }

  const expireAtDate = new Date(nowMs + EVENT_TTL_DAYS * 86_400_000);
  const writes: FirestoreWrite[] = [];

  // 1. Player document upsert
  const playerDocFields: Record<string, unknown> = {
    playerId,
    gameId: payload.gameId,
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
  const playerTransforms: FieldTransform[] = [{ fieldPath: "lastSeen", setToServerValue: "REQUEST_TIME" }];
  if (isNewPlayer) {
    playerTransforms.push({ fieldPath: "firstSeen", setToServerValue: "REQUEST_TIME" });
  }

  writes.push({
    update: {
      name: docResourceName(deps.projectId, playerPath),
      fields: encodeFirestoreFields(playerDocFields),
    },
    updateMask: {
      fieldPaths: Object.keys(playerDocFields),
    },
    updateTransforms: playerTransforms,
  });

  // 2. Presence document upsert
  writes.push(presenceWrite);

  // 3. Raw telemetry events + aggregate deltas
  let sessionStartedInBatch = false;
  let sessionDurationSumDelta = 0;
  let sessionDurationCountDelta = 0;
  let adRevMicrosDelta = 0;
  const eventCountsDelta: Record<string, number> = {};
  const nextUuid = deps.uuid ?? (() => crypto.randomUUID());

  for (const ev of payload.events) {
    const evPath = `games/${payload.gameId}/events/${nextUuid()}`;
    writes.push({
      update: {
        name: docResourceName(deps.projectId, evPath),
        fields: encodeFirestoreFields({
          clientTsMs: ev.tsMs,
          playerId,
          gameId: payload.gameId,
          sessionId: payload.sessionId,
          name: ev.name,
          params: ev.params,
          country: geo.country,
          city: geo.city,
          deviceModel: payload.device.model,
          expireAt: expireAtDate,
        }),
      },
      updateTransforms: [{ fieldPath: "ts", setToServerValue: "REQUEST_TIME" }],
    });

    eventCountsDelta[ev.safeKey] = (eventCountsDelta[ev.safeKey] ?? 0) + 1;

    if (ev.name === "session_start" || ev.name === "app_session_start" || ev.name === "session_summary") {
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

  // 4. Daily counters
  const incrementSessions =
    sessionStartedInBatch || isNewPlayer || payload.profile.sessionIndex > prevSessionIndex;

  const dailyFields: Record<string, unknown> = {
    date: todayUtc,
    gameId: payload.gameId,
  };
  const dailyTransforms: FieldTransform[] = [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }];

  if (isNewPlayer) {
    dailyTransforms.push({ fieldPath: "newPlayers", increment: { integerValue: "1" } });
  }
  if (isNewDailyActive) {
    dailyTransforms.push({ fieldPath: "activePlayers", increment: { integerValue: "1" } });
    const countryKey = geo.country.replace(/[^A-Z0-9_]/g, "") || "ZZ";
    dailyTransforms.push({ fieldPath: `byCountry.${countryKey}`, increment: { integerValue: "1" } });
  }
  if (incrementSessions) {
    dailyTransforms.push({ fieldPath: "sessions", increment: { integerValue: "1" } });
  }
  if (adRevMicrosDelta > 0) {
    dailyTransforms.push({ fieldPath: "adRevMicros", increment: { integerValue: String(adRevMicrosDelta) } });
  }
  if (sessionDurationCountDelta > 0) {
    dailyTransforms.push({
      fieldPath: "sessionDurationSumS",
      increment: { doubleValue: sessionDurationSumDelta },
    });
    dailyTransforms.push({
      fieldPath: "sessionDurationCount",
      increment: { integerValue: String(sessionDurationCountDelta) },
    });
  }

  for (const [safeName, delta] of Object.entries(eventCountsDelta)) {
    dailyTransforms.push({
      fieldPath: `eventCounts.${safeName}`,
      increment: { integerValue: String(delta) },
    });
  }

  writes.push({
    update: {
      name: docResourceName(deps.projectId, dailyPath),
      fields: encodeFirestoreFields(dailyFields),
    },
    updateMask: {
      fieldPaths: Object.keys(dailyFields),
    },
    updateTransforms: dailyTransforms,
  });

  await deps.db.commitWrites(writes);

  return {
    acceptedEvents: payload.events.length,
    dateKey: todayUtc,
    geo,
  };
}

export async function handleDeletePlayer(
  rawData: unknown,
  auth: VerifiedFirebaseUser,
  deps: Pick<HandlerDeps, "projectId" | "db">
): Promise<{ deletedDocs: number }> {
  if (!auth.admin) {
    throw new ApiError("permission-denied", "Admin claim is required to delete player records.");
  }

  const body = (rawData && typeof rawData === "object" ? rawData : {}) as Record<string, unknown>;
  const gameId = typeof body.gameId === "string" ? body.gameId.trim() : "";
  const playerId = truncateString(body.playerId, 128);

  if (!/^[a-z0-9_-]{2,64}$/.test(gameId) || !playerId) {
    throw new ApiError("invalid-argument", "Valid gameId and playerId are required.");
  }

  let deletedDocs = 0;

  while (true) {
    const names = await deps.db.queryDocumentNamesByField(
      `games/${gameId}`,
      "events",
      "playerId",
      playerId,
      450
    );
    if (names.length === 0) break;

    await deps.db.commitWrites(names.map((name) => ({ delete: name })));
    deletedDocs += names.length;
    if (names.length < 450) break;
  }

  await deps.db.commitWrites([
    { delete: docResourceName(deps.projectId, `games/${gameId}/players/${playerId}`) },
    { delete: docResourceName(deps.projectId, `games/${gameId}/presence/${playerId}`) },
  ]);
  deletedDocs += 2;

  seenPlayerTodayCache.delete(`${gameId}:${playerId}`);

  return { deletedDocs };
}
