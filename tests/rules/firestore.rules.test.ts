import { readFileSync } from "node:fs";
import path from "node:path";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";

const RULES_PATH = path.resolve(process.cwd(), "firestore.rules");
let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "demo-game-hub-rules",
    firestore: {
      rules: readFileSync(RULES_PATH, "utf8"),
      host: "127.0.0.1",
      port: 8080,
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "games/mahjong_tile_match"), {
      displayName: "Mahjong Tile Match",
      packageName: "com.Rockfall.MahjongTileMatch",
      enabled: true,
    });
    await setDoc(doc(db, "games/mahjong_tile_match/players/p1"), {
      playerId: "p1",
      country: "IN",
    });
    await setDoc(doc(db, "games/mahjong_tile_match/events/e1"), {
      playerId: "p1",
      name: "level_end",
    });
    await setDoc(doc(db, "games/mahjong_tile_match/presence/p1"), {
      playerId: "p1",
      level: 3,
    });
    await setDoc(doc(db, "games/mahjong_tile_match/daily/2026-12-03"), {
      activePlayers: 1,
    });
    await setDoc(doc(db, "_rateLimits/p1"), { count: 1 });
  });
});

afterAll(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

describe("Firestore Security Rules", () => {
  it("denies unauthenticated read and write everywhere", async () => {
    const db = testEnv.unauthenticatedContext().firestore();

    await assertFails(getDoc(doc(db, "games/mahjong_tile_match")));
    await assertFails(getDoc(doc(db, "games/mahjong_tile_match/players/p1")));
    await assertFails(getDoc(doc(db, "games/mahjong_tile_match/events/e1")));
    await assertFails(getDoc(doc(db, "games/mahjong_tile_match/presence/p1")));
    await assertFails(getDoc(doc(db, "games/mahjong_tile_match/daily/2026-12-03")));

    await assertFails(setDoc(doc(db, "games/new_game"), { enabled: true }));
    await assertFails(setDoc(doc(db, "games/mahjong_tile_match/players/p2"), { playerId: "p2" }));
    await assertFails(setDoc(doc(db, "games/mahjong_tile_match/events/e2"), { name: "x" }));
  });

  it("denies anonymous player read and write everywhere", async () => {
    const db = testEnv
      .authenticatedContext("anon_player", {
        firebase: { sign_in_provider: "anonymous" },
      })
      .firestore();

    await assertFails(getDoc(doc(db, "games/mahjong_tile_match")));
    await assertFails(getDoc(doc(db, "games/mahjong_tile_match/players/p1")));
    await assertFails(getDoc(doc(db, "games/mahjong_tile_match/players/anon_player")));
    await assertFails(getDoc(doc(db, "games/mahjong_tile_match/events/e1")));
    await assertFails(getDoc(doc(db, "_rateLimits/anon_player")));

    await assertFails(setDoc(doc(db, "games/mahjong_tile_match/players/anon_player"), { playerId: "anon_player" }));
    await assertFails(setDoc(doc(db, "games/mahjong_tile_match/presence/anon_player"), { playerId: "anon_player" }));
    await assertFails(setDoc(doc(db, "games/mahjong_tile_match/events/e2"), { name: "level_start" }));
    await assertFails(setDoc(doc(db, "games/mahjong_tile_match/daily/2026-12-03"), { activePlayers: 99 }));
    await assertFails(setDoc(doc(db, "_rateLimits/anon_player"), { count: 0 }));
  });

  it("denies non-admin authenticated GitHub user", async () => {
    const db = testEnv
      .authenticatedContext("non_admin_gh", {
        firebase: { sign_in_provider: "github.com" },
      })
      .firestore();

    await assertFails(getDoc(doc(db, "games/mahjong_tile_match")));
    await assertFails(getDoc(doc(db, "games/mahjong_tile_match/players/p1")));
    await assertFails(getDoc(doc(db, "games/mahjong_tile_match/events/e1")));
    await assertFails(getDoc(doc(db, "games/mahjong_tile_match/daily/2026-12-03")));

    await assertFails(setDoc(doc(db, "games/other_game"), { enabled: true }));
    await assertFails(setDoc(doc(db, "games/mahjong_tile_match/players/p1"), { hacked: true }));
  });

  it("allows admin to read games/** and write only games/{gameId} config docs", async () => {
    const db = testEnv
      .authenticatedContext("admin_uid", {
        admin: true,
        firebase: { sign_in_provider: "github.com" },
      })
      .firestore();

    await assertSucceeds(getDoc(doc(db, "games/mahjong_tile_match")));
    await assertSucceeds(getDoc(doc(db, "games/mahjong_tile_match/players/p1")));
    await assertSucceeds(getDoc(doc(db, "games/mahjong_tile_match/events/e1")));
    await assertSucceeds(getDoc(doc(db, "games/mahjong_tile_match/presence/p1")));
    await assertSucceeds(getDoc(doc(db, "games/mahjong_tile_match/daily/2026-12-03")));

    // Admin can configure game entries directly from the Games page.
    await assertSucceeds(
      setDoc(doc(db, "games/puzzle_two"), {
        displayName: "Puzzle Two",
        packageName: "com.Rockfall.PuzzleTwo",
        enabled: true,
      })
    );

    // Admin CANNOT write client player/event/presence/daily telemetry or read internal rate limits.
    await assertFails(setDoc(doc(db, "games/mahjong_tile_match/players/p1"), { mutated: true }));
    await assertFails(setDoc(doc(db, "games/mahjong_tile_match/events/e_fake"), { name: "fake" }));
    await assertFails(setDoc(doc(db, "games/mahjong_tile_match/presence/p1"), { level: 99 }));
    await assertFails(setDoc(doc(db, "games/mahjong_tile_match/daily/2026-12-03"), { activePlayers: 999 }));
    await assertFails(getDoc(doc(db, "_rateLimits/p1")));
  });
});
