#!/usr/bin/env node
/**
 * Grants custom claim `{ admin: true }` to a Firebase Auth user by UID using
 * Application Default Credentials (no service-account JSON key file needed).
 *
 * Usage:
 *   gcloud auth application-default login   # or GOOGLE_APPLICATION_CREDENTIALS in ephemeral shell
 *   node scripts/set-admin.mjs <FIREBASE_UID>
 */

import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "mahjong-tile-match-3a1ef";
const uid = process.argv[2]?.trim();

if (!uid || uid.startsWith("-")) {
  console.error("Usage: node scripts/set-admin.mjs <FIREBASE_UID>");
  process.exit(1);
}

initializeApp({
  credential: applicationDefault(),
  projectId: PROJECT_ID,
});

const auth = getAuth();

try {
  const user = await auth.getUser(uid);
  const nextClaims = { ...(user.customClaims ?? {}), admin: true };
  await auth.setCustomUserClaims(uid, nextClaims);

  console.log(`Granted admin: true to Firebase UID "${uid}" on project "${PROJECT_ID}".`);
  console.log("");
  console.log("IMPORTANT: Firebase ID tokens cache custom claims for up to 1 hour.");
  console.log("You MUST click 'Sign out' in Game Hub Admin and sign in again with GitHub for the admin claim to apply.");
} catch (err) {
  console.error("Failed to set admin claim:", err instanceof Error ? err.message : String(err));
  console.error("Ensure Application Default Credentials are configured (e.g., `gcloud auth application-default login`) and the UID exists in Firebase Auth.");
  process.exit(1);
}
