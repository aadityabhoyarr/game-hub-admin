# Manual Setup Steps — Game Hub Admin ($0 Spark + Cloudflare Worker)

This setup runs **100% free with no credit card / no Firebase Blaze upgrade required**:
* **Firebase Spark (Free):** Firebase Auth, Firestore (`1 GiB`, `50K` reads/day, `20K` writes/day), Analytics, Remote Config, Crashlytics.
* **Cloudflare Workers (Free):** `ingest` + `deletePlayer` (`100,000` requests/day free, includes built-in City/Country GeoIP with zero card required).
* **GitHub Pages (Free):** Static React admin dashboard.

Never commit secrets, service-account JSON files, or OAuth client secrets to GitHub.

---

## 1. Deploy Firestore Rules & Indexes (Spark, $0)
Your `(default)` Firestore database is already created on `mahjong-tile-match-3a1ef`.
1. From `C:\Devlopment\game-hub-admin`, deploy **Firestore rules & indexes only** (no Blaze needed!):
   ```powershell
   firebase use mahjong-tile-match-3a1ef
   firebase deploy --only firestore
   ```
2. Configure the automatic **60-day TTL** for raw `events` docs:
   * Open [Firebase Console → Firestore Database → Time-to-live](https://console.firebase.google.com/project/mahjong-tile-match-3a1ef/firestore/ttl) (or Google Cloud Console → Firestore → Time-to-live).
   * Click **Create policy**:
     * Collection group: **`events`**
     * Timestamp field: **`expireAt`**
     * Click **Create**.

---

## 2. Enable Firebase Auth Providers (Anonymous + GitHub)
1. In Firebase Console, go to **Build → Authentication → Get started**.
2. Open the **Sign-in method** tab:
   * Enable **Anonymous** (used by Unity mobile clients) → **Save**.
   * Click **Add new provider → GitHub** and leave the tab open to copy the **Authorization callback URL**:
     ```text
     https://mahjong-tile-match-3a1ef.firebaseapp.com/__/auth/handler
     ```

---

## 3. Create GitHub OAuth App (Paste Secret ONLY into Firebase)
1. In GitHub, go to **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Fill in:
   * **Application name:** `Game Hub Admin`
   * **Homepage URL:** `https://aadityabhoyarr.github.io/game-hub-admin/`
   * **Authorization callback URL:** `https://mahjong-tile-match-3a1ef.firebaseapp.com/__/auth/handler`
3. Click **Register application**, copy the **Client ID**, generate & copy the **Client secret**, paste both **ONLY into Firebase Console → Authentication → Sign-in method → GitHub**, then click **Save**.
4. In Firebase Console → **Authentication → Settings → Authorized domains**, add:
   ```text
   aadityabhoyarr.github.io
   ```

---

## 4. Deploy the Free Cloudflare Worker Backend (`worker/`)
1. Create a free Cloudflare account (no card needed) and log in from `C:\Devlopment\game-hub-admin\worker`:
   ```powershell
   cd C:\Devlopment\game-hub-admin\worker
   npx wrangler login
   ```
2. In [Firebase Console → Project settings → Service accounts](https://console.firebase.google.com/project/mahjong-tile-match-3a1ef/settings/serviceaccounts), click **Generate new private key** and save the `.json` file **outside this repo** (for example in `C:\Users\adi\Downloads\`).
3. Upload that JSON key securely as an encrypted Cloudflare Worker Secret (never committed to Git):
   ```powershell
   Get-Content -Raw "C:\Users\adi\Downloads\<YOUR_KEY_FILE>.json" | npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON
   ```
4. Deploy the Worker and copy the printed `https://game-hub-ingest.<your-subdomain>.workers.dev` URL:
   ```powershell
   npx wrangler deploy
   ```
   *(Keep the temporary downloaded JSON file ONLY until Step 5 finishes, then delete it permanently.)*

---

## 5. Add Web Config Variables, Grant Admin Claim & Delete Temp Key
1. In Firebase Console → **Project settings → General → Your apps → Add app → Web (`</>`)**, register `Game Hub Admin` and copy the public Firebase Web SDK config.
2. On GitHub, open **`aadityabhoyarr/game-hub-admin` → Settings → Secrets and variables → Actions → Variables** tab and add:
   * `VITE_FIREBASE_API_KEY`
   * `VITE_FIREBASE_AUTH_DOMAIN`
   * `VITE_FIREBASE_PROJECT_ID` (`mahjong-tile-match-3a1ef`)
   * `VITE_FIREBASE_STORAGE_BUCKET`
   * `VITE_FIREBASE_MESSAGING_SENDER_ID`
   * `VITE_FIREBASE_APP_ID`
   * `VITE_WORKER_URL` (`https://game-hub-ingest.<your-subdomain>.workers.dev`)
   * *(Optional)* `VITE_FIREBASE_MEASUREMENT_ID`
3. Re-run **Deploy Game Hub Admin to GitHub Pages** in GitHub **Actions**.
4. Open https://aadityabhoyarr.github.io/game-hub-admin/ and click **Sign in with GitHub** once (expected `Access denied` before claim is set).
5. Copy your GitHub user's **User UID** from Firebase Console → **Authentication → Users**, and run `set-admin.mjs` using your temporary downloaded key:
   ```powershell
   cd C:\Devlopment\game-hub-admin
   $env:GOOGLE_APPLICATION_CREDENTIALS = "C:\Users\adi\Downloads\<YOUR_KEY_FILE>.json"
   node scripts/set-admin.mjs <YOUR_FIREBASE_UID>
   Remove-Item "C:\Users\adi\Downloads\<YOUR_KEY_FILE>.json" -Force
   ```
6. Back in **Game Hub Admin**, click **Sign out**, sign in again with GitHub, and in the **Games** page verify/create:
   * `gameId`: `mahjong_tile_match`
   * `displayName`: `Mahjong Tile Match`
   * `packageName`: `com.Rockfall.MahjongTileMatch`
   * `enabled`: `true`

---

## 6. Point Unity at Your Cloudflare Worker
1. Either paste `https://game-hub-ingest.<your-subdomain>.workers.dev/ingest` into `FallbackWorkerIngestUrl` in `Assets/Script/Analytics/MahjongDashboardSink.cs` (or reply with your Worker URL so I update it for you), **OR** publish Firebase Remote Config parameter `ingest_url = https://game-hub-ingest.<your-subdomain>.workers.dev/ingest`.
