# Manual Setup Steps — Game Hub Admin

Complete these operator steps **in exact order**. Never commit secrets, service-account JSON files, or OAuth client secrets to the repository.

---

## 1. Firebase Billing & Budget Alert
1. Open [Firebase Console](https://console.firebase.google.com/project/mahjong-tile-match-3a1ef/overview) for **`mahjong-tile-match-3a1ef`**.
2. Click **Upgrade** (bottom-left) → switch from Spark to **Blaze (Pay as you go)** (required for Cloud Functions v2; stays within free monthly quotas at small/medium volume).
3. In **Google Cloud Billing → Budgets & alerts**, create a monthly budget alert (e.g. **\$5** / **\$10** at `50%`, `90%`, `100%`) so there are no billing surprises.

---

## 2. Enable Cloud Firestore (`asia-south1`) & TTL Policy
1. In Firebase Console, open **Build → Firestore Database** → **Create database**.
2. Choose **Standard edition** → Location **`asia-south1` (Mumbai)** → **Start in production mode** → **Create**.
3. Configure the automatic **60-day TTL** for raw `events` docs:
   * Go to **Firestore Database → Time-to-live (TTL)** (or Google Cloud Console → Firestore → Indexes / Time-to-live).
   * Click **Create policy**:
     * Collection group: **`events`**
     * Timestamp field: **`expireAt`**
     * Click **Create**.

---

## 3. Enable Firebase Auth Providers (Anonymous + GitHub)
1. In Firebase Console, go to **Build → Authentication → Get started**.
2. Open the **Sign-in method** tab:
   * Enable **Anonymous** (used by Unity mobile clients to call `ingest`) → **Save**.
   * Click **Add new provider → GitHub** and leave the tab open to copy the **Authorization callback URL**:
     ```text
     https://mahjong-tile-match-3a1ef.firebaseapp.com/__/auth/handler
     ```

---

## 4. Create GitHub OAuth App (and Paste Secret ONLY into Firebase)
1. In GitHub, go to **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Fill in:
   * **Application name:** `Game Hub Admin`
   * **Homepage URL:** `https://<YOUR_GITHUB_USERNAME>.github.io/game-hub-admin/`
   * **Authorization callback URL:** `https://mahjong-tile-match-3a1ef.firebaseapp.com/__/auth/handler`
3. Click **Register application**, copy the **Client ID**, click **Generate a new client secret**, and copy the **Client secret**.
4. Paste both **ONLY into the Firebase Console → Authentication → Sign-in method → GitHub** fields, then click **Save**. Never save the Client secret into any file in the repo.
5. In Firebase Console → **Authentication → Settings → Authorized domains**, click **Add domain** and add:
   ```text
   <YOUR_GITHUB_USERNAME>.github.io
   ```

---

## 5. Deploy Cloud Functions, Firestore Rules & Indexes from Your Machine
From inside `C:\Devlopment\game-hub-admin`:
```bash
firebase login
firebase use mahjong-tile-match-3a1ef
firebase deploy --only functions,firestore
```
*(Remember: `firestore.rules`, `firestore.indexes.json`, and Functions v2 in `asia-south1` deploy directly via your local CLI — do not upload a service-account JSON key to GitHub.)*

---

## 6. Sign In Once & Grant Yourself `admin: true`
1. Open your GitHub Pages dashboard (`https://<YOUR_GITHUB_USERNAME>.github.io/game-hub-admin/`) — or local dev (`npm run dev`) — and click **Sign in with GitHub**.
   * You will initially see **`Access denied`** (this is expected before your UID receives the admin claim).
2. In Firebase Console → **Authentication → Users**, copy your GitHub user's **User UID**.
3. Ensure Application Default Credentials are active on your machine (using Google Cloud SDK `gcloud auth application-default login`), then run:
   ```bash
   cd C:\Devlopment\game-hub-admin
   node scripts/set-admin.mjs <YOUR_FIREBASE_UID>
   ```
4. Return to **Game Hub Admin**, click **Sign out** (or refresh after denied sign-out), and **sign in again with GitHub** so your fresh token includes `{ admin: true }`.
5. Go to **Games** inside the dashboard and confirm/add your first game:
   * `gameId`: `mahjong_tile_match`
   * `displayName`: `Mahjong Tile Match`
   * `packageName`: `com.Rockfall.MahjongTileMatch`
   * `enabled`: `true`

---

## 7. Add Public Firebase Web Config Variables to GitHub Actions
1. In Firebase Console → **Project settings → General → Your apps → Add app → Web (`</>`)**, register a Web app named `Game Hub Admin` (no Firebase Hosting needed).
2. Copy the public web SDK config fields (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`).
3. On GitHub, open your repository **`game-hub-admin` → Settings → Secrets and variables → Actions → Variables** tab (NOT Secrets — these are public build-time Vite variables) and add:
   * `VITE_FIREBASE_API_KEY`
   * `VITE_FIREBASE_AUTH_DOMAIN`
   * `VITE_FIREBASE_PROJECT_ID` (`mahjong-tile-match-3a1ef`)
   * `VITE_FIREBASE_STORAGE_BUCKET`
   * `VITE_FIREBASE_MESSAGING_SENDER_ID`
   * `VITE_FIREBASE_APP_ID`
   * *(Optional)* `VITE_FIREBASE_MEASUREMENT_ID`
4. Re-run the **Deploy to GitHub Pages** workflow in the **Actions** tab (or push a commit) so the live Pages bundle picks up all `VITE_FIREBASE_*` variables.
