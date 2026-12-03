export type TimeRangeKey = "live" | "24h" | "7d" | "30d";

export interface GameConfig {
  id: string;
  displayName: string;
  packageName: string;
  enabled: boolean;
  color: string;
  createdAt?: Date | null;
}

export interface PlayerLabels {
  ltv_bucket: string;
  ad_tier: string;
  skill_tier: string;
  frustration: string;
  churn_risk: string;
  country_tier: string;
  device_tier: string;
  install_src: string;
}

export interface PlayerDoc {
  playerId: string;
  gameId: string;
  firstSeen: Date | null;
  lastSeen: Date | null;
  lastActiveDate: string;
  country: string;
  region: string;
  city: string;
  approxLat: number | null;
  approxLng: number | null;
  deviceModel: string;
  os: string;
  osVersion: string;
  deviceTier: "low" | "mid" | "high" | string;
  language: string;
  appVersion: string;
  sessionIndex: number;
  daysSinceInstall: number;
  abVariant: string;
  labels: PlayerLabels;
  totals: Record<string, number>;
}

export interface TelemetryEventDoc {
  id: string;
  gameId: string;
  ts: Date | null;
  clientTsMs: number;
  playerId: string;
  sessionId: string;
  name: string;
  params: Record<string, string | number | boolean>;
  country: string;
  city: string;
  deviceModel: string;
}

export interface PresenceDoc {
  playerId: string;
  gameId: string;
  lastSeen: Date | null;
  level: number | null;
  screen: string;
  country: string;
  city: string;
  approxLat: number | null;
  approxLng: number | null;
  deviceModel: string;
  deviceTier: string;
}

export interface DailyAggregateDoc {
  date: string;
  gameId: string;
  newPlayers: number;
  activePlayers: number;
  sessions: number;
  adRevMicros: number;
  sessionDurationSumS: number;
  sessionDurationCount: number;
  eventCounts: Record<string, number>;
  byCountry: Record<string, number>;
}

export const LABEL_FIELDS: Array<{ key: keyof PlayerLabels; label: string }> = [
  { key: "ltv_bucket", label: "LTV" },
  { key: "ad_tier", label: "Ad Tier" },
  { key: "skill_tier", label: "Skill" },
  { key: "frustration", label: "Frustration" },
  { key: "churn_risk", label: "Churn Risk" },
  { key: "country_tier", label: "Country" },
  { key: "device_tier", label: "Device" },
  { key: "install_src", label: "Source" },
];
