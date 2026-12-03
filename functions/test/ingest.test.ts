import { describe, expect, it } from "vitest";
import { handleDeletePlayer, handleIngest } from "../src/handlers";
import { RATE_LIMIT_MAX_CALLS } from "../src/validation";

/**
 * Lightweight in-memory Firestore fake implementing doc/collection/batch/transaction/increment
 * so function unit tests run deterministically offline without network/secrets.
 */
function createFakeFirestore(initialDocs: Record<string, Record<string, unknown>> = {}) {
  const store = new Map<string, Record<string, unknown>>();
  for (const [k, v] of Object.entries(initialDocs)) {
    store.set(k, structuredClone(v));
  }

  let autoCounter = 0;

  function applyIncrement(target: Record<string, unknown>, patch: Record<string, unknown>, merge: boolean) {
    const base: Record<string, unknown> = merge ? { ...target } : {};
    for (const [rawKey, val] of Object.entries(patch)) {
      const sentinel = val as { operand?: number; constructor?: { name?: string } };
      const isIncrement = sentinel?.constructor?.name === "NumericIncrementTransform" && typeof sentinel.operand === "number";
      if (rawKey.includes(".")) {
        const parts = rawKey.split(".");
        let cursor = base;
        for (let i = 0; i < parts.length - 1; i++) {
          const part = parts[i];
          if (typeof cursor[part] !== "object" || cursor[part] === null) {
            cursor[part] = {};
          } else {
            cursor[part] = { ...(cursor[part] as Record<string, unknown>) };
          }
          cursor = cursor[part] as Record<string, unknown>;
        }
        const leaf = parts[parts.length - 1];
        if (isIncrement) {
          const prev = typeof cursor[leaf] === "number" ? (cursor[leaf] as number) : 0;
          cursor[leaf] = prev + (sentinel.operand ?? 0);
        } else {
          cursor[leaf] = val;
        }
        continue;
      }

      if (isIncrement) {
        const prev = typeof base[rawKey] === "number" ? (base[rawKey] as number) : 0;
        base[rawKey] = prev + (sentinel.operand ?? 0);
      } else {
        base[rawKey] = val;
      }
    }
    return base;
  }

  function makeDocRef(path: string) {
    return {
      path,
      id: path.split("/").pop() ?? "",
      async get() {
        const data = store.get(path);
        return {
          exists: data !== undefined,
          id: path.split("/").pop() ?? "",
          data: () => (data ? structuredClone(data) : undefined),
        };
      },
    };
  }

  const db = {
    _store: store,
    doc: (path: string) => makeDocRef(path),
    collection: (colPath: string) => ({
      doc: (id?: string) => makeDocRef(`${colPath}/${id ?? `auto_${++autoCounter}`}`),
      where: (field: string, op: string, targetVal: unknown) => {
        const queryObj = {
          select: () => queryObj,
          limit: (n: number) => ({
            async get() {
              const matched: Array<{ ref: ReturnType<typeof makeDocRef> }> = [];
              for (const [docPath, docData] of store.entries()) {
                if (docPath.startsWith(`${colPath}/`) && op === "==" && docData[field] === targetVal) {
                  matched.push({ ref: makeDocRef(docPath) });
                  if (matched.length >= n) break;
                }
              }
              return { empty: matched.length === 0, size: matched.length, docs: matched };
            },
          }),
        };
        return queryObj;
      },
    }),
    async runTransaction<T>(fn: (tx: { get: (r: ReturnType<typeof makeDocRef>) => Promise<unknown>; set: (r: ReturnType<typeof makeDocRef>, d: Record<string, unknown>) => void; update: (r: ReturnType<typeof makeDocRef>, d: Record<string, unknown>) => void }) => Promise<T>) {
      const writes: Array<() => void> = [];
      const tx = {
        get: (r: ReturnType<typeof makeDocRef>) => r.get(),
        set: (r: ReturnType<typeof makeDocRef>, d: Record<string, unknown>) => {
          writes.push(() => store.set(r.path, applyIncrement(store.get(r.path) ?? {}, d, false)));
        },
        update: (r: ReturnType<typeof makeDocRef>, d: Record<string, unknown>) => {
          writes.push(() => store.set(r.path, applyIncrement(store.get(r.path) ?? {}, d, true)));
        },
      };
      const result = await fn(tx);
      for (const w of writes) w();
      return result;
    },
    batch() {
      const ops: Array<() => void> = [];
      return {
        set: (r: ReturnType<typeof makeDocRef>, d: Record<string, unknown>, opts?: { merge?: boolean }) => {
          ops.push(() => store.set(r.path, applyIncrement(store.get(r.path) ?? {}, d, Boolean(opts?.merge))));
        },
        delete: (r: ReturnType<typeof makeDocRef>) => {
          ops.push(() => store.delete(r.path));
        },
        async commit() {
          for (const op of ops) op();
        },
      };
    },
  };

  return db;
}

const VALID_BASE_PAYLOAD = {
  gameId: "mahjong_tile_match",
  consent: true,
  sessionId: "sess_001",
  appVersion: "1.0.2",
  device: {
    model: "Pixel 7",
    os: "Android",
    osVersion: "14",
    tier: "high",
    language: "en",
  },
  profile: {
    sessionIndex: 1,
    daysSinceInstall: 0,
    abVariant: "control",
    labels: {
      ltv_bucket: "B1",
      ad_tier: "low",
      skill_tier: "novice",
      frustration: "none",
      churn_risk: "low",
      country_tier: "T3",
      device_tier: "high",
      install_src: "organic",
    },
    totals: { levelsPlayed: 1, wins: 1 },
  },
  heartbeat: { level: 1, screen: "board" },
  events: [
    {
      name: "level_end",
      tsMs: 1_764_780_000_000,
      params: { level_id: 1, result: "win", duration_s: 31.4, score: 1200 },
    },
    {
      name: "ad_paid",
      tsMs: 1_764_780_005_000,
      params: { ad_format: "rewarded", value: 0.0025, currency: "USD" },
    },
    {
      name: "session_summary",
      tsMs: 1_764_780_010_000,
      params: { session_len_s: 90, levels: 1, wins: 1 },
    },
  ],
};

describe("ingest Cloud Function", () => {
  it("accepts a valid batch, resolves approx city geo without storing IP, and updates daily increments", async () => {
    const db = createFakeFirestore({
      "games/mahjong_tile_match": { displayName: "Mahjong Tile Match", enabled: true },
    });

    const callerIp = "203.0.113.42";
    const fixedNow = Date.UTC(2026, 11, 3, 14, 0, 0);

    const res = await handleIngest(
      VALID_BASE_PAYLOAD,
      { uid: "player_abc_123" },
      { headers: { "x-forwarded-for": `${callerIp}, 10.0.0.1` } },
      {
        db: db as never,
        nowMs: () => fixedNow,
        lookupGeo: () => ({ country: "IN", region: "MH", city: "Pune", ll: [18.52043, 73.85674] }),
      }
    );

    expect(res.acceptedEvents).toBe(3);
    expect(res.dateKey).toBe("2026-12-03");
    expect(res.geo).toEqual({
      country: "IN",
      region: "MH",
      city: "Pune",
      approxLat: 18.52,
      approxLng: 73.86,
    });

    const playerDoc = db._store.get("games/mahjong_tile_match/players/player_abc_123");
    expect(playerDoc?.country).toBe("IN");
    expect(playerDoc?.city).toBe("Pune");
    expect(playerDoc?.approxLat).toBe(18.52);
    expect(playerDoc?.approxLng).toBe(73.86);

    const dailyDoc = db._store.get("games/mahjong_tile_match/daily/2026-12-03");
    expect(dailyDoc?.newPlayers).toBe(1);
    expect(dailyDoc?.activePlayers).toBe(1);
    expect(dailyDoc?.sessions).toBe(1);
    expect(dailyDoc?.adRevMicros).toBe(2500);
    expect(dailyDoc?.sessionDurationSumS).toBe(90);
    expect(dailyDoc?.sessionDurationCount).toBe(1);

    // Ensure raw caller IP is never persisted anywhere in Firestore.
    const allSerialized = JSON.stringify(Array.from(db._store.entries()));
    expect(allSerialized).not.toContain(callerIp);

    // Second call on same UTC day must NOT double-increment newPlayers or activePlayers.
    await handleIngest(
      { ...VALID_BASE_PAYLOAD, events: [{ name: "tutorial_step", tsMs: fixedNow, params: { step_id: "s1" } }] },
      { uid: "player_abc_123" },
      { headers: { "x-forwarded-for": callerIp } },
      { db: db as never, nowMs: () => fixedNow + 5000, lookupGeo: () => ({ country: "IN", city: "Pune", ll: [18.52, 73.86] }) }
    );

    const dailyAfter = db._store.get("games/mahjong_tile_match/daily/2026-12-03");
    expect(dailyAfter?.newPlayers).toBe(1);
    expect(dailyAfter?.activePlayers).toBe(1);
  });

  it("rejects consent=false and unauthenticated calls", async () => {
    const db = createFakeFirestore({ "games/mahjong_tile_match": { enabled: true } });

    await expect(
      handleIngest(VALID_BASE_PAYLOAD, undefined, undefined, { db: db as never })
    ).rejects.toThrow(/UID is required/i);

    await expect(
      handleIngest({ ...VALID_BASE_PAYLOAD, consent: false }, { uid: "u1" }, undefined, { db: db as never })
    ).rejects.toThrow(/consent/i);
  });

  it("rejects oversized batches (> 50 events, > 25 params, > 64KB payload) and strips PII/truncates strings", async () => {
    const db = createFakeFirestore({ "games/mahjong_tile_match": { enabled: true } });

    const tooManyEvents = Array.from({ length: 51 }, (_, i) => ({
      name: `ev_${i}`,
      tsMs: 1700000000000 + i,
      params: {},
    }));
    await expect(
      handleIngest({ ...VALID_BASE_PAYLOAD, events: tooManyEvents }, { uid: "u1" }, undefined, { db: db as never })
    ).rejects.toThrow(/Too many events/i);

    const tooManyParams: Record<string, number> = {};
    for (let i = 0; i < 26; i++) tooManyParams[`p_${i}`] = i;
    await expect(
      handleIngest(
        { ...VALID_BASE_PAYLOAD, events: [{ name: "x", tsMs: 1, params: tooManyParams }] },
        { uid: "u1" },
        undefined,
        { db: db as never }
      )
    ).rejects.toThrow(/26 params/i);

    const hugeString = "a".repeat(70_000);
    await expect(
      handleIngest({ ...VALID_BASE_PAYLOAD, sessionId: hugeString }, { uid: "u1" }, undefined, { db: db as never })
    ).rejects.toThrow(/byte limit/i);

    // Valid event with >100-char string and banned PII params gets truncated + stripped cleanly.
    const longStr = "x".repeat(150);
    await handleIngest(
      {
        ...VALID_BASE_PAYLOAD,
        events: [
          {
            name: "level_start",
            tsMs: 1700000000000,
            params: { note: longStr, ip: "1.2.3.4", gaid: "secret-gaid", email: "a@b.com" },
          },
        ],
      },
      { uid: "u_sanitize" },
      undefined,
      { db: db as never, nowMs: () => Date.UTC(2026, 11, 3) }
    );

    const evEntry = Array.from(db._store.entries()).find(([k]) => k.startsWith("games/mahjong_tile_match/events/"));
    const evParams = evEntry?.[1]?.params as Record<string, unknown>;
    expect(String(evParams.note).length).toBe(100);
    expect(evParams.ip).toBeUndefined();
    expect(evParams.gaid).toBeUndefined();
    expect(evParams.email).toBeUndefined();
  });

  it("rejects disabled games and enforces per-uid rate limits (~30/min)", async () => {
    const db = createFakeFirestore({
      "games/disabled_game": { enabled: false },
      "games/mahjong_tile_match": { enabled: true },
    });

    await expect(
      handleIngest({ ...VALID_BASE_PAYLOAD, gameId: "disabled_game" }, { uid: "u1" }, undefined, { db: db as never })
    ).rejects.toThrow(/disabled/i);

    const t0 = Date.UTC(2026, 11, 3, 12, 0, 0);
    for (let i = 0; i < RATE_LIMIT_MAX_CALLS; i++) {
      await handleIngest(
        { ...VALID_BASE_PAYLOAD, events: [] },
        { uid: "rate_user" },
        undefined,
        { db: db as never, nowMs: () => t0 + i * 100 }
      );
    }

    await expect(
      handleIngest(
        { ...VALID_BASE_PAYLOAD, events: [] },
        { uid: "rate_user" },
        undefined,
        { db: db as never, nowMs: () => t0 + 10_000 }
      )
    ).rejects.toThrow(/Rate limit exceeded/i);
  });

  it("deletePlayer requires admin claim and removes player, presence, and event docs", async () => {
    const db = createFakeFirestore({
      "games/mahjong_tile_match/players/p1": { playerId: "p1" },
      "games/mahjong_tile_match/presence/p1": { playerId: "p1" },
      "games/mahjong_tile_match/events/e1": { playerId: "p1", name: "level_end" },
      "games/mahjong_tile_match/events/e2": { playerId: "p2", name: "level_end" },
    });

    await expect(
      handleDeletePlayer({ gameId: "mahjong_tile_match", playerId: "p1" }, { uid: "normal_user", token: {} }, db as never)
    ).rejects.toThrow(/Admin privileges required/i);

    const out = await handleDeletePlayer(
      { gameId: "mahjong_tile_match", playerId: "p1" },
      { uid: "admin_uid", token: { admin: true } },
      db as never
    );

    expect(out.deletedDocs).toBe(3);
    expect(db._store.has("games/mahjong_tile_match/players/p1")).toBe(false);
    expect(db._store.has("games/mahjong_tile_match/presence/p1")).toBe(false);
    expect(db._store.has("games/mahjong_tile_match/events/e1")).toBe(false);
    expect(db._store.has("games/mahjong_tile_match/events/e2")).toBe(true);
  });
});
