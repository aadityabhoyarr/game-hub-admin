import { ApiError } from "./validation";

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { mapValue: { fields: Record<string, FirestoreValue> } }
  | { arrayValue: { values: FirestoreValue[] } };

export interface FieldTransform {
  fieldPath: string;
  setToServerValue?: "REQUEST_TIME";
  increment?: { integerValue: string } | { doubleValue: number };
}

export interface FirestoreWrite {
  update?: {
    name: string;
    fields: Record<string, FirestoreValue>;
  };
  updateMask?: {
    fieldPaths: string[];
  };
  updateTransforms?: FieldTransform[];
  delete?: string;
}

export class ServerTimestampMarker {}
export const SERVER_TIMESTAMP = new ServerTimestampMarker();

export function docResourceName(projectId: string, relativePath: string): string {
  const cleanPath = relativePath.replace(/^\/+/, "");
  return `projects/${projectId}/databases/(default)/documents/${cleanPath}`;
}

export function encodeFirestoreValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (value instanceof Date) {
    return { timestampValue: value.toISOString() };
  }
  if (typeof value === "boolean") {
    return { booleanValue: value };
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return { doubleValue: 0 };
    }
    if (Number.isInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (typeof value === "string") {
    return { stringValue: value };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((item) => encodeFirestoreValue(item)) } };
  }
  if (typeof value === "object") {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

export function encodeFirestoreFields(obj: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = encodeFirestoreValue(v);
    }
  }
  return fields;
}

export function decodeFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val) return null;
  if ("nullValue" in val) return null;
  if ("booleanValue" in val) return val.booleanValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return val.doubleValue;
  if ("stringValue" in val) return val.stringValue;
  if ("timestampValue" in val) return val.timestampValue;
  if ("arrayValue" in val) {
    return (val.arrayValue.values ?? []).map((item) => decodeFirestoreValue(item));
  }
  if ("mapValue" in val) {
    return decodeFirestoreFields(val.mapValue.fields ?? {});
  }
  return null;
}

export function decodeFirestoreFields(fields: Record<string, FirestoreValue> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

export interface FirestoreClient {
  getDocument(relativePath: string): Promise<{ exists: boolean; data: Record<string, unknown> | null }>;
  commitWrites(writes: FirestoreWrite[]): Promise<void>;
  queryDocumentNamesByField(
    parentRelativePath: string,
    collectionId: string,
    fieldPath: string,
    stringValue: string,
    limit: number
  ): Promise<string[]>;
}

export function createFirestoreRestClient(
  projectId: string,
  accessToken: string,
  fetchImpl: typeof fetch = fetch
): FirestoreClient {
  const dbBase = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };

  return {
    async getDocument(relativePath: string) {
      const cleanPath = relativePath.replace(/^\/+/, "");
      const res = await fetchImpl(`${dbBase}/${cleanPath}`, { headers });
      if (res.status === 404) {
        return { exists: false, data: null };
      }
      if (!res.ok) {
        const msg = await res.text().catch(() => "");
        throw new ApiError("internal", `Firestore GET ${cleanPath} failed (${res.status}): ${msg.slice(0, 200)}`);
      }
      const json = (await res.json()) as { fields?: Record<string, FirestoreValue> };
      return { exists: true, data: decodeFirestoreFields(json.fields) };
    },

    async commitWrites(writes: FirestoreWrite[]) {
      if (writes.length === 0) return;
      const res = await fetchImpl(`${dbBase}:commit`, {
        method: "POST",
        headers,
        body: JSON.stringify({ writes }),
      });
      if (!res.ok) {
        const msg = await res.text().catch(() => "");
        throw new ApiError("internal", `Firestore commit failed (${res.status}): ${msg.slice(0, 300)}`);
      }
    },

    async queryDocumentNamesByField(
      parentRelativePath: string,
      collectionId: string,
      fieldPath: string,
      stringValue: string,
      limit: number
    ) {
      const cleanParent = parentRelativePath.replace(/^\/+/, "");
      const url = cleanParent ? `${dbBase}/${cleanParent}:runQuery` : `${dbBase}:runQuery`;
      const res = await fetchImpl(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId }],
            where: {
              fieldFilter: {
                field: { fieldPath },
                op: "EQUAL",
                value: { stringValue },
              },
            },
            select: {
              fields: [{ fieldPath: "__name__" }],
            },
            limit,
          },
        }),
      });
      if (!res.ok) {
        const msg = await res.text().catch(() => "");
        throw new ApiError("internal", `Firestore query failed (${res.status}): ${msg.slice(0, 200)}`);
      }
      const rows = (await res.json()) as Array<{ document?: { name?: string } }>;
      const names: string[] = [];
      for (const row of rows) {
        if (row.document?.name) {
          names.push(row.document.name);
        }
      }
      return names;
    },
  };
}
