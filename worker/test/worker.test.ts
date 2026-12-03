import { beforeEach, describe, expect, it } from "vitest";
import { VerifiedFirebaseUser } from "../src/firebaseAuth";
import { FirestoreClient, FirestoreWrite } from "../src/firestoreRest";
import { clearHandlerCachesForTests, handleDeletePlayer, handleIngest } from "../src/handlers";
import { ApiError, unwrapCallableEnvelope } from "../src/validation";

function createMockFirestore(initialDocs: Record<string, Record<string, unknown>> = {}) {
  const store = new Map<string, Record<string, unknown>>(Object.entries(initialDocs));
  const commits: FirestoreWrite[][] = [];
  let reads = 0;

  const client: FirestoreClient = {
    async getDocument(relativePath) {
      reads++;
      const found = store.get(relativePath);
      return found ? { exists: true, data: found } : { exists: false, data: null };
    },
    async commitWrites(writes) {
      commits.push(writes);
    },
    async queryDocumentNamesByField(_parent, _col, _field, _val) {
      return ["projects/mahjong-tile-match-3a1ef/databases/(default)/documents/games/mahjong_tile_match/events/e1"];
    },
  };

  return {
    client,
    commits,
    getReads: () => reads,
  };
}

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    gameId: "mahjong_tile_match",
    consent: true,
    sessionId: "s_100",
    appVersion: "1.0.0",
    device: {
      model: "Pixel 7",
      os: "android",
      osVersion: "14",
      tier: "high",
      language: "en",
    },
    profile: {
      sessionIndex: 2,
      daysSinceInstall: 1,
      abVariant: "control",
      labels: {
        ltv_bucket: "B1",
        ad_tier: "low",
        skill_tier: "casual",
        frustration: "none",
        churn_risk: "low",
        country_tier: "T3",
        device_tier: "high",
        install_src: "organic",
      },
      totals: {
        levelsPlayed: 5,
        wins: 4,
        fails: 1,
        adRevMicros: 2500,
      },
    },
    heartbeat: { level: 5, screen: "board" },
    events: [
      {
        name: "level_end",
        tsMs: 1764780199000,
        params: { level_id: 5, result: "win", score: 1200 },
      },
      {
        name: "ad_paid",
        tsMs: 1764780200000,
        params: { value: 0.0045, currency: "USD", ip: "1.2.3.4" },
      },
    ],
    ...overrides,
  };
}

const playerAuth: VerifiedFirebaseUser = { uid: "anon_uid_1", admin: false };
const adminAuth: VerifiedFirebaseUser = { uid: "admin_uid_1", admin: true };

describe("Cloudflare Worker ingest & Spark optimizations", () => {
  beforeEach(() => {
    clearHandlerCachesForTests();
  });

  it("unwraps Firebase Unity callable envelopes and Int64Value strings", () => {
    const wrapped = {
      data: {
        gameId: "mahjong_tile_match",
        consent: true,
        profile: {
          sessionIndex: { "@type": "type.googleapis.com/google.protobuf.Int64Value", value: "7" },
        },
        events: [
          {
            name: "level_start",
            tsMs: { "@type": "type.googleapis.com/google.protobuf.Int64Value", value: "1764780100000" },
            params: {
              level_id: { "@type": "type.googleapis.com/google.protobuf.Int64Value", value: "3" },
            },
          },
        ],
      },
    };

    const { payload, isCallable } = unwrapCallableEnvelope(wrapped);
    expect(isCallable).toBe(true);
    const typed = payload as { profile: { sessionIndex: number }; events: Array<{ tsMs: number; params: { level_id: number } }> };
    expect(typed.profile.sessionIndex).toBe(7);
    expect(typed.events[0].tsMs).toBe(1764780100000);
    expect(typed.events[0].params.level_id).toBe(3);
  });

  it("rejects consent !== true", async () => {
    const db = createMockFirestore({ "games/mahjong_tile_match": { enabled: true } });
    await expect(
      handleIngest(validPayload({ consent: false }), playerAuth, null, {
        projectId: "mahjong-tile-match-3a1ef",
        db: db.client,
      })
    ).rejects.toMatchObject({ code: "failed-precondition" } satisfies Partial<ApiError>);
  });

  it("derives rounded Cloudflare GeoIP, strips banned PII keys, and emits Firestore commit writes", async () => {
    const db = createMockFirestore({ "games/mahjong_tile_match": { enabled: true } });
    const res = await handleIngest(
      validPayload(),
      playerAuth,
      { country: "in", region: "Maharashtra", city: "Pune", latitude: "18.52043", longitude: "73.85674" },
      {
        projectId: "mahjong-tile-match-3a1ef",
        db: db.client,
        nowMs: () => Date.UTC(2026, 11, 3, 15, 0, 0),
        uuid: () => "ev_uuid_1",
      }
    );

    expect(res.acceptedEvents).toBe(2);
    expect(res.dateKey).toBe("2026-12-03");
    expect(res.geo).toEqual({
      country: "IN",
      region: "Maharashtra",
      city: "Pune",
      approxLat: 18.52,
      approxLng: 73.86,
    });

    expect(db.commits).toHaveLength(1);
    const writes = db.commits[0];
    // player + presence + 2 events + daily = 5 atomic writes
    expect(writes).toHaveLength(5);

    const adEventWrite = writes[3];
    const adParams = (adEventWrite.update?.fields.params as { mapValue: { fields: Record<string, unknown> } }).mapValue.fields;
    expect(adParams.ip).toBeUndefined();
    expect(adParams.currency).toEqual({ stringValue: "USD" });

    const dailyWrite = writes[4];
    expect(dailyWrite.updateTransforms).toEqual(
      expect.arrayContaining([
        { fieldPath: "newPlayers", increment: { integerValue: "1" } },
        { fieldPath: "activePlayers", increment: { integerValue: "1" } },
        { fieldPath: "byCountry.IN", increment: { integerValue: "1" } },
        { fieldPath: "adRevMicros", increment: { integerValue: "4500" } },
        { fieldPath: "eventCounts.level_end", increment: { integerValue: "1" } },
        { fieldPath: "eventCounts.ad_paid", increment: { integerValue: "1" } },
      ])
    );
  });

  it("reduces empty 60s heartbeats to 0 reads and 1 presence write on Spark after first active write", async () => {
    const db = createMockFirestore({ "games/mahjong_tile_match": { enabled: true } });
    const now = Date.UTC(2026, 11, 3, 15, 0, 0);

    await handleIngest(
      validPayload({ events: [{ name: "app_session_start", tsMs: now, params: {} }] }),
      playerAuth,
      { country: "IN", city: "Pune" },
      { projectId: "mahjong-tile-match-3a1ef", db: db.client, nowMs: () => now, uuid: () => "u1" }
    );
    const readsAfterFirst = db.getReads();

    const hbRes = await handleIngest(
      validPayload({ events: [], heartbeat: { level: 6, screen: "board" } }),
      playerAuth,
      { country: "IN", city: "Pune" },
      { projectId: "mahjong-tile-match-3a1ef", db: db.client, nowMs: () => now + 60_000 }
    );

    expect(hbRes.acceptedEvents).toBe(0);
    expect(db.getReads()).toBe(readsAfterFirst);
    expect(db.commits[1]).toHaveLength(1);
    expect(db.commits[1][0].update?.name).toContain("/presence/anon_uid_1");
  });

  it("enforces admin claim on handleDeletePlayer", async () => {
    const db = createMockFirestore();
    await expect(
      handleDeletePlayer({ gameId: "mahjong_tile_match", playerId: "anon_uid_1" }, playerAuth, {
        projectId: "mahjong-tile-match-3a1ef",
        db: db.client,
      })
    ).rejects.toMatchObject({ code: "permission-denied" } satisfies Partial<ApiError>);

    const res = await handleDeletePlayer({ gameId: "mahjong_tile_match", playerId: "anon_uid_1" }, adminAuth, {
      projectId: "mahjong-tile-match-3a1ef",
      db: db.client,
    });
    expect(res.deletedDocs).toBe(3);
  });
});
