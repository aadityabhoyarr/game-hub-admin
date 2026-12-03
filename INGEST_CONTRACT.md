# Game Hub Admin — Telemetry Ingest Contract (`v1`)

All telemetry enters Firestore through the backend **`ingest`** endpoint — either:
* **Free Spark Plan (Default / Active):** Cloudflare Worker (`worker/`, `$0` free tier, no billing card required), deployed to `https://game-hub-ingest.<subdomain>.workers.dev/ingest`, or
* **Blaze Plan (Optional):** Firebase Functions v2 callable `ingest` (`region: asia-south1`, project `mahjong-tile-match-3a1ef`).

Both endpoints accept identical Firebase Callable JSON (`{ "data": ... }`) or plain JSON payloads with `Authorization: Bearer <FirebaseAnonymousIdToken>`. Clients never write directly to `players`, `events`, `presence`, or `daily`.

---

## Authentication & Authorization

* **Caller Auth:** Firebase Anonymous Auth (`request.auth.uid` required; unauthenticated calls fail with `unauthenticated`).
* **Player Identity:** `playerId = request.auth.uid` (never trusted from client body).
* **Consent Gate:** `data.consent === true` is mandatory. Any other value fails with `failed-precondition`.
* **Game Gate:** `games/{gameId}` must exist and have `enabled === true` (`not-found` or `failed-precondition`).
* **Rate Limit:** Per-UID sliding/fixed 60-second window capped at **30 calls/min** (`resource-exhausted`).

---

## Request Payload (`data`)

```json
{
  "gameId": "mahjong_tile_match",
  "consent": true,
  "sessionId": "s_1764780123_ab12",
  "appVersion": "1.0.0",
  "device": {
    "model": "Pixel 7",
    "os": "Android",
    "osVersion": "14",
    "tier": "high",
    "language": "en"
  },
  "profile": {
    "sessionIndex": 4,
    "daysSinceInstall": 2,
    "abVariant": "control",
    "labels": {
      "ltv_bucket": "B1",
      "ad_tier": "low",
      "skill_tier": "casual",
      "frustration": "none",
      "churn_risk": "low",
      "country_tier": "T2",
      "device_tier": "high",
      "install_src": "organic"
    },
    "totals": {
      "levelsPlayed": 8,
      "wins": 6,
      "fails": 2,
      "adsShown": 4,
      "rewardedShown": 2,
      "interstitialsShown": 2,
      "adRevMicros": 3200
    }
  },
  "heartbeat": {
    "level": 5,
    "screen": "board"
  },
  "events": [
    {
      "name": "level_end",
      "tsMs": 1764780199000,
      "params": {
        "level_id": 5,
        "result": "win",
        "duration_s": 42.5,
        "score": 1850
      }
    }
  ]
}
```

---

## Validation & Privacy Caps

| Rule | Limit | Enforcement |
| :--- | :--- | :--- |
| Max payload size | `65,536` bytes (serialized UTF-8) | Rejected (`invalid-argument`) |
| Max events per call | `50` events | Rejected (`invalid-argument`) |
| Max params per event | `25` keys | Rejected (`invalid-argument`) |
| Param types | `string \| number \| boolean` only | Nested objects/arrays rejected (`invalid-argument`) |
| Max string length | `100` characters | Truncated server-side (`name` / keys `<= 40` chars) |
| PII / IDs | No raw IP, no GAID/IDFA, no emails/names | Strip/ban keys matching `ip`, `gaid`, `idfa`, `email`, `advertising_id`; caller IP used **only in memory** |
| GeoIP resolution | Server-side via offline `geoip-lite` | Derives `country`, `region`, `city`, and `approxLat` / `approxLng` rounded to `2` decimals (`~1.1 km`) |

---

## Firestore Side Effects (Admin SDK Batched Writes)

Under `games/{gameId}`:

1. **`players/{playerId}`:** Upserts `firstSeen` (on first write), `lastSeen`, `lastActiveDate` (`YYYY-MM-DD` UTC), derived city-level geo (`country`, `region`, `city`, `approxLat`, `approxLng`), device fields, `appVersion`, `sessionIndex`, `abVariant`, `labels`, `totals`.
2. **`presence/{playerId}`:** Updated on every valid call (with `heartbeat` or latest level/screen + derived geo) so the Live view (`lastSeen >= now - 2m`) stays current.
3. **`events/{autoId}`:** Writes each sanitized event with server `ts`, `playerId`, `sessionId`, `country`, `city`, `deviceModel`, and `expireAt = now + 60 days` (requires Firestore TTL policy enabled on `events.expireAt`).
4. **`daily/{yyyy-MM-dd}`:** Atomically updates via `FieldValue.increment`:
   * `newPlayers` (+1 only on first player sight)
   * `activePlayers` (+1 only when previous `players/{playerId}.lastActiveDate !== today`)
   * `sessions` (+1 on `session_summary` / `session_start`, or when `sessionIndex` increases)
   * `eventCounts.<safeEventName>` (+1 per event)
   * `adRevMicros` (+micros converted from `ad_paid.value * 1_000_000`)
   * `byCountry.<ISO2>` (+1 on new active player for day)

---

## Admin Callable: `deletePlayer`

* `deletePlayer({ gameId, playerId })` — requires `request.auth.token.admin === true`.
* Deletes `games/{gameId}/players/{playerId}`, `games/{gameId}/presence/{playerId}`, and all documents in `games/{gameId}/events` matching `playerId` in batches of `<= 450`.
