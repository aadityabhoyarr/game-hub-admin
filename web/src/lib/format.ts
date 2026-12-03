import { format, formatDistanceToNow } from "date-fns";
import { Timestamp } from "firebase/firestore";
import { TelemetryEventDoc } from "../types/telemetry";

export function toDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (value instanceof Timestamp) return value.toDate();
  if (typeof value === "object" && "toDate" in value && typeof (value as { toDate: () => Date }).toDate === "function") {
    return (value as { toDate: () => Date }).toDate();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value);
  }
  return null;
}

export function shortId(id: string, len: number = 6): string {
  if (!id) return "—";
  return id.length <= len ? id : id.slice(0, len);
}

export function formatMicrosUsd(micros: number | undefined | null): string {
  const val = typeof micros === "number" && Number.isFinite(micros) ? micros / 1_000_000 : 0;
  return val < 0.01 && val > 0 ? `$${val.toFixed(4)}` : `$${val.toFixed(2)}`;
}

export function formatDurationSeconds(sec: number | undefined | null): string {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) return "0s";
  const rounded = Math.round(sec);
  const mins = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return mins > 0 ? `${mins}m ${rem}s` : `${rem}s`;
}

export function formatLocalTime(date: Date | null): string {
  if (!date) return "—";
  return format(date, "MMM d, HH:mm:ss");
}

export function formatShortClock(date: Date | null): string {
  if (!date) return "—";
  return format(date, "HH:mm");
}

export function formatRelativeTime(date: Date | null): string {
  if (!date) return "—";
  return formatDistanceToNow(date, { addSuffix: true });
}

export function formatEventNarrative(ev: TelemetryEventDoc): string {
  const pid = shortId(ev.playerId, 4);
  const loc = [ev.city && ev.city !== "Unknown" ? ev.city : null, ev.country && ev.country !== "ZZ" ? ev.country : null]
    .filter(Boolean)
    .join(", ") || "Unknown location";
  const timeClock = formatShortClock(ev.ts);
  const device = ev.deviceModel || "Unknown device";
  const p = ev.params ?? {};

  if (ev.name === "session_start") {
    return `Player ${pid} opened the game ${timeClock} from ${loc} on ${device}`;
  }
  if (ev.name === "level_start") {
    return `Player ${pid} started Lv ${p.level_id ?? "?"} (${p.variant ?? "control"})`;
  }
  if (ev.name === "level_end") {
    return `Player ${pid} ${p.result ?? "ended"} Lv ${p.level_id ?? "?"} in ${p.duration_s ?? "?"}s (score ${p.score ?? 0})`;
  }
  if (ev.name === "ad_paid") {
    return `Ad paid ${p.ad_format ?? "ad"} $${Number(p.value ?? 0).toFixed(4)} ${p.currency ?? "USD"}`;
  }
  if (ev.name === "ad_skipped") {
    return `Skipped ${p.placement ?? "ad"} (${p.reason ?? "policy"})`;
  }
  if (ev.name === "label_change") {
    return `${p.label ?? "label"}: ${p.from ?? "?"} -> ${p.to ?? "?"}`;
  }
  if (ev.name === "session_summary") {
    return `Session ended (${p.session_len_s ?? 0}s, ${p.wins ?? 0}W/${p.fails ?? 0}F, ${p.ads_shown ?? 0} ads)`;
  }

  return Object.entries(p)
    .slice(0, 4)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ") || ev.name;
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | boolean | null | undefined>>): void {
  const escapeCell = (cell: unknown): string => {
    const str = cell === null || cell === undefined ? "" : String(cell);
    return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const lines = [headers.map(escapeCell).join(","), ...rows.map((r) => r.map(escapeCell).join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
