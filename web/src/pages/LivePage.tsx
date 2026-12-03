import React, { useEffect, useMemo, useState } from "react";
import { Activity } from "lucide-react";
import { GeoClusterMap, GeoMapPoint } from "../components/GeoClusterMap";
import { DeviceTierBadge } from "../components/LabelBadges";
import { EmptyState, ErrorBanner, LoadingState } from "../components/States";
import { useDashboard } from "../context/DashboardContext";
import { subscribeOnlinePresence } from "../lib/firestoreQueries";
import { formatLocalTime, formatRelativeTime, shortId } from "../lib/format";
import { PresenceDoc } from "../types/telemetry";

export const LivePage: React.FC = () => {
  const { activeGameIds, getGameMeta, isLoadingGames } = useDashboard();
  const [cutoffMs, setCutoffMs] = useState<number>(() => Date.now() - 2 * 60 * 1000);
  const [rows, setRows] = useState<PresenceDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  // Refresh the 2-minute active cutoff every 30s so idle players expire cleanly.
  useEffect(() => {
    const id = window.setInterval(() => setCutoffMs(Date.now() - 2 * 60 * 1000), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (activeGameIds.length === 0) {
      setRows([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    const unsubscribe = subscribeOnlinePresence(
      activeGameIds,
      cutoffMs,
      (nextRows) => {
        setRows(nextRows);
        setLoading(false);
      },
      (err) => {
        setError(err);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [activeGameIds, cutoffMs]);

  const mapPoints = useMemo<GeoMapPoint[]>(
    () =>
      rows
        .filter((r) => typeof r.approxLat === "number" && typeof r.approxLng === "number")
        .map((r) => ({
          id: `${r.gameId}:${r.playerId}`,
          lat: r.approxLat!,
          lng: r.approxLng!,
          city: r.city,
          country: r.country,
          playerId: r.playerId,
          deviceModel: r.deviceModel,
          subtitle: r.level !== null ? `Lv ${r.level} · ${r.screen}` : r.screen,
        })),
    [rows]
  );

  if (isLoadingGames || loading) {
    return <LoadingState label="Subscribing to live presence..." />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="flex items-center gap-3">
          <div className="relative flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-2xl font-bold text-slate-100">{rows.length}</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
                Players online
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Realtime presence within 2 minutes (cutoff auto-refreshes every 30s)
            </p>
          </div>
        </div>
      </div>

      {error && <ErrorBanner error={error} />}

      <GeoClusterMap points={mapPoints} mode="pulse" heightClassName="h-[360px]" />

      {rows.length === 0 ? (
        <EmptyState
          title="No players online right now"
          subtitle="Players appear here automatically within 2 minutes of sending an ingest call or heartbeat."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
          <table className="min-w-full divide-y divide-slate-800 text-left text-xs">
            <thead className="bg-slate-900 text-slate-400 uppercase">
              <tr>
                <th className="px-4 py-3">Player</th>
                <th className="px-4 py-3">Game</th>
                <th className="px-4 py-3">Device</th>
                <th className="px-4 py-3">City / Country</th>
                <th className="px-4 py-3">Level</th>
                <th className="px-4 py-3">Last Seen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-slate-200">
              {rows.map((r) => {
                const game = getGameMeta(r.gameId);
                return (
                  <tr key={`${r.gameId}:${r.playerId}`} className="hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono text-indigo-300" title={r.playerId}>
                      {shortId(r.playerId, 8)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: game.color }} />
                        <span>{game.displayName}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span>{r.deviceModel}</span>
                        <DeviceTierBadge tier={r.deviceTier} />
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {r.city}, {r.country}
                    </td>
                    <td className="px-4 py-3">
                      {r.level !== null ? `Lv ${r.level}` : "—"} ·{" "}
                      <span className="text-slate-400">{r.screen}</span>
                    </td>
                    <td className="px-4 py-3 text-slate-300" title={formatLocalTime(r.lastSeen)}>
                      {formatRelativeTime(r.lastSeen)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
