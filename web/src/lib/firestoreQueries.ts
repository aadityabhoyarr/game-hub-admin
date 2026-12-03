import {
  DocumentData,
  QueryConstraint,
  QueryDocumentSnapshot,
  Timestamp,
  collection,
  doc,
  getCountFromServer,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  where,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { subDays, format } from "date-fns";
import { auth, db, functions, workerBaseUrl } from "./firebase";
import { toDate } from "./format";
import {
  DailyAggregateDoc,
  GameConfig,
  PlayerDoc,
  PlayerLabels,
  PresenceDoc,
  TelemetryEventDoc,
  TimeRangeKey,
} from "../types/telemetry";

function requireDb() {
  if (!db) throw new Error("Firestore is not initialized.");
  return db;
}

export function timeRangeToStartDate(range: TimeRangeKey): Date {
  const now = Date.now();
  switch (range) {
    case "live":
      return new Date(now - 2 * 60 * 1000);
    case "24h":
      return new Date(now - 24 * 60 * 60 * 1000);
    case "7d":
      return new Date(now - 7 * 24 * 60 * 60 * 1000);
    case "30d":
    default:
      return new Date(now - 30 * 24 * 60 * 60 * 1000);
  }
}

export async function fetchGames(): Promise<GameConfig[]> {
  const firestore = requireDb();
  const snap = await getDocs(collection(firestore, "games"));
  const list: GameConfig[] = snap.docs.map((d) => {
    const raw = d.data();
    return {
      id: d.id,
      displayName: String(raw.displayName || d.id),
      packageName: String(raw.packageName || ""),
      enabled: raw.enabled !== false,
      color: String(raw.color || "#6366f1"),
      createdAt: toDate(raw.createdAt),
    };
  });
  return list.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export async function upsertGameConfig(game: Omit<GameConfig, "createdAt">, isNew: boolean): Promise<void> {
  const firestore = requireDb();
  const ref = doc(firestore, "games", game.id);
  const payload: Record<string, unknown> = {
    displayName: game.displayName.trim(),
    packageName: game.packageName.trim(),
    enabled: Boolean(game.enabled),
    color: game.color || "#6366f1",
  };
  if (isNew) {
    payload.createdAt = serverTimestamp();
  }
  await setDoc(ref, payload, { merge: true });
}

export async function fetchDailyRange(gameIds: string[], days: number = 14): Promise<DailyAggregateDoc[]> {
  if (gameIds.length === 0) return [];
  const firestore = requireDb();
  const startStr = format(subDays(new Date(), Math.max(1, days - 1)), "yyyy-MM-dd");

  const perGame = await Promise.all(
    gameIds.map(async (gameId) => {
      const q = query(
        collection(firestore, "games", gameId, "daily"),
        where("date", ">=", startStr),
        orderBy("date", "asc"),
        limit(days + 2)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const raw = d.data();
        return {
          date: String(raw.date || d.id),
          gameId,
          newPlayers: Number(raw.newPlayers || 0),
          activePlayers: Number(raw.activePlayers || 0),
          sessions: Number(raw.sessions || 0),
          adRevMicros: Number(raw.adRevMicros || 0),
          sessionDurationSumS: Number(raw.sessionDurationSumS || 0),
          sessionDurationCount: Number(raw.sessionDurationCount || 0),
          eventCounts: (raw.eventCounts as Record<string, number>) ?? {},
          byCountry: (raw.byCountry as Record<string, number>) ?? {},
        } satisfies DailyAggregateDoc;
      });
    })
  );

  return perGame.flat();
}

export async function fetchOnlineCount(gameIds: string[], cutoffMs: number): Promise<number> {
  if (gameIds.length === 0) return 0;
  const firestore = requireDb();
  const cutoffTs = Timestamp.fromMillis(cutoffMs);
  const counts = await Promise.all(
    gameIds.map(async (gameId) => {
      const q = query(collection(firestore, "games", gameId, "presence"), where("lastSeen", ">=", cutoffTs));
      const res = await getCountFromServer(q);
      return res.data().count;
    })
  );
  return counts.reduce((sum, n) => sum + n, 0);
}

export function subscribeOnlinePresence(
  gameIds: string[],
  cutoffMs: number,
  onData: (rows: PresenceDoc[]) => void,
  onError: (err: Error) => void
): () => void {
  if (gameIds.length === 0) {
    onData([]);
    return () => {};
  }
  const firestore = requireDb();
  const cutoffTs = Timestamp.fromMillis(cutoffMs);
  const byGame = new Map<string, PresenceDoc[]>();

  const emit = () => {
    const merged = Array.from(byGame.values()).flat();
    merged.sort((a, b) => (b.lastSeen?.getTime() ?? 0) - (a.lastSeen?.getTime() ?? 0));
    onData(merged);
  };

  const unsubs = gameIds.map((gameId) => {
    const q = query(
      collection(firestore, "games", gameId, "presence"),
      where("lastSeen", ">=", cutoffTs),
      orderBy("lastSeen", "desc"),
      limit(300)
    );
    return onSnapshot(
      q,
      (snap) => {
        byGame.set(
          gameId,
          snap.docs.map((d) => {
            const raw = d.data();
            return {
              playerId: String(raw.playerId || d.id),
              gameId,
              lastSeen: toDate(raw.lastSeen),
              level: typeof raw.level === "number" ? raw.level : null,
              screen: String(raw.screen || "active"),
              country: String(raw.country || "ZZ"),
              city: String(raw.city || "Unknown"),
              approxLat: typeof raw.approxLat === "number" ? raw.approxLat : null,
              approxLng: typeof raw.approxLng === "number" ? raw.approxLng : null,
              deviceModel: String(raw.deviceModel || "Unknown"),
              deviceTier: String(raw.deviceTier || "mid"),
            };
          })
        );
        emit();
      },
      (err) => onError(err)
    );
  });

  return () => {
    unsubs.forEach((u) => u());
  };
}

export interface PlayerFilterOptions {
  country: string;
  deviceTier: string;
  labelKey: keyof PlayerLabels | "";
  labelValue: string;
  lastSeenHours: number | null;
}

export type PlayerCursors = Record<string, QueryDocumentSnapshot<DocumentData> | null>;

function mapPlayerDoc(gameId: string, d: QueryDocumentSnapshot<DocumentData>): PlayerDoc {
  const raw = d.data();
  const labels = (raw.labels as Partial<PlayerLabels>) ?? {};
  return {
    playerId: String(raw.playerId || d.id),
    gameId,
    firstSeen: toDate(raw.firstSeen),
    lastSeen: toDate(raw.lastSeen),
    lastActiveDate: String(raw.lastActiveDate || ""),
    country: String(raw.country || "ZZ"),
    region: String(raw.region || ""),
    city: String(raw.city || "Unknown"),
    approxLat: typeof raw.approxLat === "number" ? raw.approxLat : null,
    approxLng: typeof raw.approxLng === "number" ? raw.approxLng : null,
    deviceModel: String(raw.deviceModel || "Unknown"),
    os: String(raw.os || "Unknown"),
    osVersion: String(raw.osVersion || ""),
    deviceTier: String(raw.deviceTier || "mid"),
    language: String(raw.language || "en"),
    appVersion: String(raw.appVersion || ""),
    sessionIndex: Number(raw.sessionIndex || 0),
    daysSinceInstall: Number(raw.daysSinceInstall || 0),
    abVariant: String(raw.abVariant || "control"),
    labels: {
      ltv_bucket: labels.ltv_bucket ?? "B0",
      ad_tier: labels.ad_tier ?? "none",
      skill_tier: labels.skill_tier ?? "novice",
      frustration: labels.frustration ?? "none",
      churn_risk: labels.churn_risk ?? "low",
      country_tier: labels.country_tier ?? "T2",
      device_tier: labels.device_tier ?? "mid",
      install_src: labels.install_src ?? "organic",
    },
    totals: (raw.totals as Record<string, number>) ?? {},
  };
}

function buildPlayerConstraints(filters: PlayerFilterOptions, pageSize: number, cursor: QueryDocumentSnapshot<DocumentData> | null): QueryConstraint[] {
  const constraints: QueryConstraint[] = [];
  // Keep equality clauses aligned strictly with composite indexes in firestore.indexes.json.
  if (filters.labelKey && filters.labelValue) {
    constraints.push(where(`labels.${filters.labelKey}`, "==", filters.labelValue));
  } else {
    if (filters.country) {
      constraints.push(where("country", "==", filters.country.toUpperCase()));
    }
    if (filters.deviceTier) {
      constraints.push(where("deviceTier", "==", filters.deviceTier));
    }
  }
  if (filters.lastSeenHours && filters.lastSeenHours > 0) {
    constraints.push(where("lastSeen", ">=", Timestamp.fromMillis(Date.now() - filters.lastSeenHours * 3600 * 1000)));
  }
  constraints.push(orderBy("lastSeen", "desc"));
  if (cursor) {
    constraints.push(startAfter(cursor));
  }
  constraints.push(limit(pageSize));
  return constraints;
}

export async function fetchPlayersPage(
  gameIds: string[],
  filters: PlayerFilterOptions,
  cursors: PlayerCursors,
  pageSize: number = 50
): Promise<{ rows: PlayerDoc[]; nextCursors: PlayerCursors; hasMore: boolean; totalApprox: number }> {
  if (gameIds.length === 0) {
    return { rows: [], nextCursors: {}, hasMore: false, totalApprox: 0 };
  }

  const firestore = requireDb();
  const perGame = await Promise.all(
    gameIds.map(async (gameId) => {
      const col = collection(firestore, "games", gameId, "players");
      const q = query(col, ...buildPlayerConstraints(filters, pageSize, cursors[gameId] ?? null));
      const snap = await getDocs(q);

      // Lightweight count query without loading extra docs.
      const countConstraints = buildPlayerConstraints(filters, 1, null).filter((c) => c.type !== "limit" && c.type !== "startAfter");
      const countSnap = await getCountFromServer(query(col, ...countConstraints));

      return {
        gameId,
        docs: snap.docs,
        count: countSnap.data().count,
      };
    })
  );

  const combined = perGame.flatMap((entry) =>
    entry.docs.map((snapDoc) => ({
      gameId: entry.gameId,
      snapDoc,
      player: mapPlayerDoc(entry.gameId, snapDoc),
    }))
  );

  // Client-side secondary refinement when label filter is combined with country/tier.
  const refined = combined.filter(({ player }) => {
    if (filters.labelKey && filters.labelValue) {
      if (filters.country && player.country.toUpperCase() !== filters.country.toUpperCase()) return false;
      if (filters.deviceTier && player.deviceTier !== filters.deviceTier) return false;
    }
    return true;
  });

  refined.sort((a, b) => (b.player.lastSeen?.getTime() ?? 0) - (a.player.lastSeen?.getTime() ?? 0));
  const pageItems = refined.slice(0, pageSize);

  const nextCursors: PlayerCursors = { ...cursors };
  for (const gameId of gameIds) {
    const takenForGame = pageItems.filter((item) => item.gameId === gameId);
    if (takenForGame.length > 0) {
      nextCursors[gameId] = takenForGame[takenForGame.length - 1].snapDoc;
    }
  }

  const hasMore =
    refined.length > pageSize || perGame.some((entry) => entry.docs.length >= pageSize);

  return {
    rows: pageItems.map((x) => x.player),
    nextCursors,
    hasMore,
    totalApprox: perGame.reduce((sum, e) => sum + e.count, 0),
  };
}

export async function fetchPlayerEvents(
  gameId: string,
  playerId: string,
  maxEvents: number = 200
): Promise<TelemetryEventDoc[]> {
  const firestore = requireDb();
  const q = query(
    collection(firestore, "games", gameId, "events"),
    where("playerId", "==", playerId),
    orderBy("ts", "desc"),
    limit(maxEvents)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => mapEventDoc(gameId, d));
}

function mapEventDoc(gameId: string, d: QueryDocumentSnapshot<DocumentData>): TelemetryEventDoc {
  const raw = d.data();
  return {
    id: d.id,
    gameId,
    ts: toDate(raw.ts) ?? toDate(raw.clientTsMs),
    clientTsMs: Number(raw.clientTsMs || 0),
    playerId: String(raw.playerId || ""),
    sessionId: String(raw.sessionId || ""),
    name: String(raw.name || ""),
    params: (raw.params as Record<string, string | number | boolean>) ?? {},
    country: String(raw.country || "ZZ"),
    city: String(raw.city || "Unknown"),
    deviceModel: String(raw.deviceModel || "Unknown"),
  };
}

export interface LogFilterOptions {
  eventName: string;
  playerId: string;
  level: string;
  timeRange: TimeRangeKey;
}

function buildLogConstraints(filters: LogFilterOptions, limitCount: number, cursor: QueryDocumentSnapshot<DocumentData> | null): QueryConstraint[] {
  const constraints: QueryConstraint[] = [];
  const trimmedPlayer = filters.playerId.trim();
  const trimmedEvent = filters.eventName.trim();
  const levelNum = filters.level.trim() ? Number(filters.level.trim()) : NaN;

  if (trimmedPlayer) {
    constraints.push(where("playerId", "==", trimmedPlayer));
    if (trimmedEvent) constraints.push(where("name", "==", trimmedEvent));
  } else {
    if (trimmedEvent) constraints.push(where("name", "==", trimmedEvent));
    if (Number.isFinite(levelNum)) constraints.push(where("params.level_id", "==", levelNum));
  }

  const startDate = timeRangeToStartDate(filters.timeRange);
  constraints.push(where("ts", ">=", Timestamp.fromDate(startDate)));
  constraints.push(orderBy("ts", "desc"));
  if (cursor) {
    constraints.push(startAfter(cursor));
  }
  constraints.push(limit(limitCount));
  return constraints;
}

export function subscribeLogsTail(
  gameIds: string[],
  filters: LogFilterOptions,
  limitPerGame: number,
  onData: (rows: TelemetryEventDoc[], cursors: Record<string, QueryDocumentSnapshot<DocumentData> | null>) => void,
  onError: (err: Error) => void
): () => void {
  if (gameIds.length === 0) {
    onData([], {});
    return () => {};
  }
  const firestore = requireDb();
  const byGame = new Map<string, { rows: TelemetryEventDoc[]; lastDoc: QueryDocumentSnapshot<DocumentData> | null }>();

  const emit = () => {
    const merged = Array.from(byGame.values()).flatMap((x) => x.rows);
    merged.sort((a, b) => (b.ts?.getTime() ?? 0) - (a.ts?.getTime() ?? 0));
    const cursors: Record<string, QueryDocumentSnapshot<DocumentData> | null> = {};
    for (const [gId, v] of byGame.entries()) {
      cursors[gId] = v.lastDoc;
    }
    onData(merged, cursors);
  };

  const unsubs = gameIds.map((gameId) => {
    const q = query(collection(firestore, "games", gameId, "events"), ...buildLogConstraints(filters, limitPerGame, null));
    return onSnapshot(
      q,
      (snap) => {
        byGame.set(gameId, {
          rows: snap.docs.map((d) => mapEventDoc(gameId, d)),
          lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
        });
        emit();
      },
      (err) => onError(err)
    );
  });

  return () => {
    unsubs.forEach((u) => u());
  };
}

export async function fetchOlderLogs(
  gameIds: string[],
  filters: LogFilterOptions,
  cursors: Record<string, QueryDocumentSnapshot<DocumentData> | null>,
  limitPerGame: number = 50
): Promise<{ rows: TelemetryEventDoc[]; nextCursors: Record<string, QueryDocumentSnapshot<DocumentData> | null>; hasMore: boolean }> {
  const firestore = requireDb();
  const results = await Promise.all(
    gameIds.map(async (gameId) => {
      const last = cursors[gameId];
      if (!last) return { gameId, docs: [] as QueryDocumentSnapshot<DocumentData>[] };
      const q = query(collection(firestore, "games", gameId, "events"), ...buildLogConstraints(filters, limitPerGame, last));
      const snap = await getDocs(q);
      return { gameId, docs: snap.docs };
    })
  );

  const nextCursors: Record<string, QueryDocumentSnapshot<DocumentData> | null> = { ...cursors };
  const rows: TelemetryEventDoc[] = [];
  let hasMore = false;

  for (const r of results) {
    if (r.docs.length > 0) {
      nextCursors[r.gameId] = r.docs[r.docs.length - 1];
      rows.push(...r.docs.map((d) => mapEventDoc(r.gameId, d)));
      if (r.docs.length >= limitPerGame) hasMore = true;
    }
  }

  rows.sort((a, b) => (b.ts?.getTime() ?? 0) - (a.ts?.getTime() ?? 0));
  return { rows, nextCursors, hasMore };
}

export async function fetchMapPlayers(gameIds: string[], days: number = 30): Promise<PlayerDoc[]> {
  if (gameIds.length === 0) return [];
  const firestore = requireDb();
  const cutoffTs = Timestamp.fromDate(subDays(new Date(), days));

  const perGame = await Promise.all(
    gameIds.map(async (gameId) => {
      const q = query(
        collection(firestore, "games", gameId, "players"),
        where("lastSeen", ">=", cutoffTs),
        orderBy("lastSeen", "desc"),
        limit(500)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => mapPlayerDoc(gameId, d));
    })
  );

  return perGame.flat();
}

export async function deletePlayerAccount(gameId: string, playerId: string): Promise<{ deletedDocs: number }> {
  if (workerBaseUrl) {
    const user = auth?.currentUser;
    if (!user) throw new Error("Not signed in as admin.");
    const token = await user.getIdToken();
    const res = await fetch(`${workerBaseUrl}/deletePlayer`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ gameId, playerId }),
    });

    const data = (await res.json().catch(() => ({}))) as { deletedDocs?: number; message?: string; error?: string };
    if (!res.ok) {
      throw new Error(data.message || data.error || `Worker deletePlayer failed (${res.status}).`);
    }
    return { deletedDocs: Number(data.deletedDocs ?? 0) };
  }

  if (!functions) throw new Error("Firebase Functions not initialized.");
  const fn = httpsCallable<{ gameId: string; playerId: string }, { deletedDocs: number }>(functions, "deletePlayer");
  const res = await fn({ gameId, playerId });
  return res.data;
}
