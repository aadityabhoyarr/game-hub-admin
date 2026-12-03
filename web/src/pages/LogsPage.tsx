import React, { useEffect, useMemo, useState } from "react";
import { DocumentData, QueryDocumentSnapshot } from "firebase/firestore";
import { ChevronDown, ChevronRight, Download, Pause, Play } from "lucide-react";
import { EmptyState, ErrorBanner, LoadingState } from "../components/States";
import { useDashboard } from "../context/DashboardContext";
import { LogFilterOptions, fetchOlderLogs, subscribeLogsTail } from "../lib/firestoreQueries";
import { downloadCsv, formatEventNarrative, formatLocalTime, formatRelativeTime, shortId } from "../lib/format";
import { TelemetryEventDoc } from "../types/telemetry";

export const LogsPage: React.FC = () => {
  const { activeGameIds, getGameMeta, timeRange, isLoadingGames } = useDashboard();

  const [eventName, setEventName] = useState("");
  const [playerId, setPlayerId] = useState("");
  const [level, setLevel] = useState("");
  const [paused, setPaused] = useState(false);

  const [tailRows, setTailRows] = useState<TelemetryEventDoc[]>([]);
  const [olderRows, setOlderRows] = useState<TelemetryEventDoc[]>([]);
  const [cursors, setCursors] = useState<Record<string, QueryDocumentSnapshot<DocumentData> | null>>({});
  const [hasOlder, setHasOlder] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const filters: LogFilterOptions = useMemo(
    () => ({
      eventName,
      playerId,
      level,
      timeRange,
    }),
    [eventName, playerId, level, timeRange]
  );

  useEffect(() => {
    setOlderRows([]);
    setHasOlder(true);
    if (paused || activeGameIds.length === 0) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    const unsub = subscribeLogsTail(
      activeGameIds,
      filters,
      60,
      (rows, nextCursors) => {
        setTailRows(rows);
        setCursors(nextCursors);
        setLoading(false);
      },
      (err) => {
        setError(err);
        setLoading(false);
      }
    );

    return () => unsub();
  }, [activeGameIds, filters, paused]);

  const allRows = useMemo(() => {
    const seen = new Set<string>();
    const combined: TelemetryEventDoc[] = [];
    for (const r of [...tailRows, ...olderRows]) {
      const k = `${r.gameId}:${r.id}`;
      if (!seen.has(k)) {
        seen.add(k);
        combined.push(r);
      }
    }
    return combined;
  }, [tailRows, olderRows]);

  const handleLoadOlder = async () => {
    if (loadingOlder || activeGameIds.length === 0) return;
    setLoadingOlder(true);
    try {
      const res = await fetchOlderLogs(activeGameIds, filters, cursors, 50);
      setOlderRows((prev) => [...prev, ...res.rows]);
      setCursors(res.nextCursors);
      setHasOlder(res.hasMore && res.rows.length > 0);
    } catch (err) {
      setError(err instanceof Error ? err : new Error("Failed loading older logs."));
    } finally {
      setLoadingOlder(false);
    }
  };

  const toggleExpand = (idKey: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(idKey)) next.delete(idKey);
      else next.add(idKey);
      return next;
    });
  };

  const handleExportCsv = () => {
    downloadCsv(
      "telemetry-logs.csv",
      ["timestamp", "gameId", "playerId", "device", "city", "country", "eventName", "summary", "params"],
      allRows.map((ev) => [
        ev.ts?.toISOString() ?? "",
        ev.gameId,
        ev.playerId,
        ev.deviceModel,
        ev.city,
        ev.country,
        ev.name,
        formatEventNarrative(ev),
        JSON.stringify(ev.params),
      ])
    );
  };

  if (isLoadingGames) return <LoadingState />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={eventName}
            onChange={(e) => setEventName(e.target.value)}
            placeholder="Event (level_end, ad_paid...)"
            className="w-48 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          <input
            type="text"
            value={playerId}
            onChange={(e) => setPlayerId(e.target.value)}
            placeholder="Exact Player UID"
            className="w-44 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          <input
            type="number"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            placeholder="Level #"
            className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
              paused
                ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                : "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
            }`}
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {paused ? "Resume tail" : "Live tailing"}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={allRows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-600/20 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-600/35 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </button>
        </div>
      </div>

      {error && <ErrorBanner error={error} />}

      {loading ? (
        <LoadingState label="Attaching realtime event stream..." />
      ) : allRows.length === 0 ? (
        <EmptyState title="No events found for filters" subtitle="Adjust time range or wait for incoming events." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
          <table className="min-w-full divide-y divide-slate-800 text-left text-xs">
            <thead className="bg-slate-900 text-slate-400 uppercase">
              <tr>
                <th className="w-8 px-3 py-3" />
                <th className="px-3 py-3">Time</th>
                <th className="px-3 py-3">Game</th>
                <th className="px-3 py-3">Player</th>
                <th className="px-3 py-3">Device</th>
                <th className="px-3 py-3">City / Country</th>
                <th className="px-3 py-3">Event</th>
                <th className="px-3 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-slate-200">
              {allRows.map((ev) => {
                const rowKey = `${ev.gameId}:${ev.id}`;
                const expanded = expandedIds.has(rowKey);
                const game = getGameMeta(ev.gameId);

                return (
                  <React.Fragment key={rowKey}>
                    <tr
                      onClick={() => toggleExpand(rowKey)}
                      className="cursor-pointer transition hover:bg-slate-800/50"
                    >
                      <td className="px-3 py-2.5 text-slate-400">
                        {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div>{formatLocalTime(ev.ts)}</div>
                        <div className="text-[10px] text-slate-500">{formatRelativeTime(ev.ts)}</div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: game.color }} />
                          <span>{game.displayName}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-indigo-300" title={ev.playerId}>
                        {shortId(ev.playerId, 6)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{ev.deviceModel}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {ev.city}, {ev.country}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-300">
                          {ev.name}
                        </span>
                      </td>
                      <td className="max-w-md truncate px-3 py-2.5 text-slate-300" title={formatEventNarrative(ev)}>
                        {formatEventNarrative(ev)}
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="bg-slate-950/90">
                        <td colSpan={8} className="px-6 py-3">
                          <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900 p-3 font-mono text-[11px] text-slate-300">
                            {JSON.stringify(
                              {
                                id: ev.id,
                                gameId: ev.gameId,
                                playerId: ev.playerId,
                                sessionId: ev.sessionId,
                                ts: ev.ts?.toISOString() ?? null,
                                params: ev.params,
                              },
                              null,
                              2
                            )}
                          </pre>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {allRows.length > 0 && hasOlder && (
        <div className="flex justify-center">
          <button
            type="button"
            disabled={loadingOlder}
            onClick={() => void handleLoadOlder()}
            className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            {loadingOlder ? "Loading older events..." : "Load older"}
          </button>
        </div>
      )}
    </div>
  );
};
