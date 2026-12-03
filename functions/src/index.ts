import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { setGlobalOptions } from "firebase-functions/v2";
import { onCall } from "firebase-functions/v2/https";
import { handleDeletePlayer, handleIngest } from "./handlers";

initializeApp();
setGlobalOptions({ region: "asia-south1", maxInstances: 20 });

const db = getFirestore();

export const ingest = onCall({ region: "asia-south1", cors: true }, async (request) => {
  return handleIngest(
    request.data,
    request.auth ? { uid: request.auth.uid, token: request.auth.token as Record<string, unknown> } : undefined,
    request.rawRequest,
    { db }
  );
});

export const deletePlayer = onCall({ region: "asia-south1", cors: true }, async (request) => {
  return handleDeletePlayer(
    request.data,
    request.auth ? { uid: request.auth.uid, token: request.auth.token as Record<string, unknown> } : undefined,
    db
  );
});
