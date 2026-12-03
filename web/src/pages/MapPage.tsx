import React, { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { GeoClusterMap, GeoMapPoint } from "../components/GeoClusterMap";
import { EmptyState, ErrorBanner, LoadingState } from "../components/States";
import { useDashboard } from "../context/DashboardContext";
import { fetchMapPlayers, subscribeOnlinePresence } from "../lib/firestoreQueries";
import { PresenceDoc } from "../types/telemetry";

export const MapPage: React.FC = () => {
  const { activeGameIds, isLoadingGames } = useDashboard();
  const [mapMode, setMapMode] = useState<"online" | "all30d">("all30d");
  const [cutoffMs, setCutoffMs] = useState<number>(() => Date.now() - 2 * 60 * 1000);
  const [onlineRows, setOnlineRows] = useState<PresenceDoc[]>([]);
  const [liveError, setLiveError] = useState<Error | null>(null);

  useEffect(() => {
    if (mapMode !== "online") return;
    const id = window.setInterval(() => setCutoffMs(Date.now() - 2 * 60 * 1000), 30_000);
    return () => window.clearInterval(id);
  }, [mapMode]);

  useEffect(() => {
    if (mapMode !== "online" || activeGameIds.length === 0) {
      setOnlineRows([]);
      return;
    }

    const unsub = subscribeOnlinePresence(
      activeGameIds,
      cutoffMs,
      (rows) => setOnlineRows(rows),
      (err) => setLiveError(err)
    );
    return () => unsub();
  }, [mapMode, activeGameIds, cutoffMs]);

  const players30dQuery = useQuery({
    queryKey: ["map-players-30d", activeGameIds],
    queryFn: () => fetchMapPlayers(activeGameIds, 30),
    enabled: mapMode === "all30d" && activeGameIds.length > 0,
    staleTime: 60_000,
  });

  const points = useMemo<GeoMapPoint[]>(() => {
    const source = mapMode === "online" ? onlineRows : (players30dQuery.data ?? []);
    return source
      .filter((r) => typeof r.approxLat === "number" && typeof r.approxLng === "number")
      .map((r) => ({
        id: `${r.gameId}:${r.playerId}`,
        lat: r.approxLat!,
        lng: r.approxLng!,
        city: r.city,
        country: r.country,
        playerId: r.playerId,
        deviceModel: r.deviceModel,
        subtitle: r.gameId,
      }));
  }, [mapMode, onlineRows, players30dQuery.data]);

  const { topCountries, topCities } = useMemo(() => {
    const source = mapMode === "online" ? onlineRows : (players30dQuery.data ?? []);
    const countryMap = new Map<string, number>();
    const cityMap = new Map<string, number>();

    for (const r of source) {
      countryMap.set(r.country, (countryMap.get(r.country) ?? 0) + 1);
      const cityLabel = `${r.city}, ${r.country}`;
      cityMap.set(cityLabel, (cityMap.get(cityLabel) ?? 0) + 1);
    }

    return {
      topCountries: Array.from(countryMap.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
      topCities: Array.from(cityMap.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
    };
  }, [mapMode, onlineRows, players30dQuery.data]);

  if (isLoadingGames || (mapMode === "all30d" && players30dQuery.isLoading)) {
    return <LoadingState label="Loading approximate player locations..." />;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
        <div>
          <h1 className="text-sm font-semibold text-slate-100">Player Geo Map</h1>
          <p className="text-xs text-slate-400">
            Approximate location (city level, rounded to 2 decimals) — no raw IP stored
          </p>
        </div>

        <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setMapMode("online")}
            className={`rounded-md px-3 py-1.5 font-medium ${
              mapMode === "online" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Online now ({onlineRows.length})
          </button>
          <button
            type="button"
            onClick={() => setMapMode("all30d")}
            className={`rounded-md px-3 py-1.5 font-medium ${
              mapMode === "all30d" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            All players (30d)
          </button>
        </div>
      </div>

      {(liveError || players30dQuery.error) && <ErrorBanner error={liveError ?? players30dQuery.error} />}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-4">
        <div className="xl:col-span-3">
          <GeoClusterMap points={points} mode="cluster" heightClassName="h-[520px]" />
        </div>

        <aside className="space-y-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="mb-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">Top Countries</h2>
            {topCountries.length === 0 ? (
              <EmptyState title="No country data" />
            ) : (
              <ul className="space-y-1.5 text-xs">
                {topCountries.map((c) => (
                  <li key={c.name} className="flex items-center justify-between text-slate-200">
                    <span>{c.name}</span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px]">{c.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <h2 className="mb-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">Top Cities</h2>
            {topCities.length === 0 ? (
              <EmptyState title="No city data" />
            ) : (
              <ul className="space-y-1.5 text-xs">
                {topCities.map((c) => (
                  <li key={c.name} className="flex items-center justify-between text-slate-200">
                    <span className="truncate pr-2">{c.name}</span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px]">{c.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
