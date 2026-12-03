import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, X } from "lucide-react";
import { deletePlayerAccount, fetchPlayerEvents } from "../lib/firestoreQueries";
import { formatEventNarrative, formatLocalTime, formatMicrosUsd, formatRelativeTime } from "../lib/format";
import { PlayerDoc } from "../types/telemetry";
import { LabelBadgeGrid } from "./LabelBadges";
import { ErrorBanner, LoadingState } from "./States";

interface PlayerDrawerProps {
  player: PlayerDoc | null;
  onClose: () => void;
  onPlayerDeleted: () => void;
}

export const PlayerDrawer: React.FC<PlayerDrawerProps> = ({ player, onClose, onPlayerDeleted }) => {
  const queryClient = useQueryClient();
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const eventsQuery = useQuery({
    queryKey: ["player-events", player?.gameId, player?.playerId],
    queryFn: () => fetchPlayerEvents(player!.gameId, player!.playerId, 200),
    enabled: Boolean(player),
    staleTime: 15_000,
  });

  if (!player) return null;

  const handleDelete = async () => {
    const confirmed = window.confirm(
      `Permanently delete player ${player.playerId} (${player.gameId}) including presence and all events?`
    );
    if (!confirmed) return;

    setIsDeleting(true);
    setDeleteError(null);
    try {
      await deletePlayerAccount(player.gameId, player.playerId);
      await queryClient.invalidateQueries({ queryKey: ["players"] });
      onPlayerDeleted();
      onClose();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete player.");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-800 bg-slate-950 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded bg-indigo-500/15 px-2 py-0.5 text-xs font-medium text-indigo-300">
                {player.gameId}
              </span>
              <h2 className="font-mono text-sm font-semibold text-slate-100">{player.playerId}</h2>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              {player.city}, {player.country} · {player.deviceModel} ({player.os} {player.osVersion}) · v
              {player.appVersion}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDelete()}
              disabled={isDeleting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/60 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {isDeleting ? "Deleting..." : "Delete Player"}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          {deleteError && <ErrorBanner error={deleteError} />}

          <section className="space-y-2">
            <h3 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">Summary & Labels</h3>
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs sm:grid-cols-4">
              <div>
                <div className="text-slate-400">Sessions</div>
                <div className="mt-0.5 font-semibold text-slate-100">{player.sessionIndex}</div>
              </div>
              <div>
                <div className="text-slate-400">Wins / Played</div>
                <div className="mt-0.5 font-semibold text-slate-100">
                  {player.totals?.wins ?? 0} / {player.totals?.levelsPlayed ?? 0}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Lifetime Ad Rev</div>
                <div className="mt-0.5 font-semibold text-emerald-300">
                  {formatMicrosUsd(player.totals?.adRevMicros ?? 0)}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Last Seen</div>
                <div className="mt-0.5 font-semibold text-slate-100">{formatRelativeTime(player.lastSeen)}</div>
              </div>
            </div>
            <LabelBadgeGrid labels={player.labels} />
          </section>

          <section className="space-y-2">
            <h3 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">Full Profile JSON</h3>
            <pre className="max-h-56 overflow-auto rounded-xl border border-slate-800 bg-slate-900/80 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
              {JSON.stringify(
                {
                  ...player,
                  firstSeen: player.firstSeen?.toISOString() ?? null,
                  lastSeen: player.lastSeen?.toISOString() ?? null,
                },
                null,
                2
              )}
            </pre>
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
                Event Timeline (last 200)
              </h3>
              {eventsQuery.data && (
                <span className="text-xs text-slate-400">{eventsQuery.data.length} events</span>
              )}
            </div>

            {eventsQuery.isLoading ? (
              <LoadingState label="Loading player timeline..." />
            ) : eventsQuery.error ? (
              <ErrorBanner error={eventsQuery.error} onRetry={() => void eventsQuery.refetch()} />
            ) : (
              <div className="space-y-2">
                {(eventsQuery.data ?? []).map((ev) => (
                  <details
                    key={ev.id}
                    className="group rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2 text-xs"
                  >
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-300">
                          {ev.name}
                        </span>
                        <span className="text-slate-200">{formatEventNarrative(ev)}</span>
                      </div>
                      <span className="shrink-0 text-[11px] text-slate-400">{formatLocalTime(ev.ts)}</span>
                    </summary>
                    <pre className="mt-2 overflow-x-auto rounded bg-slate-950 p-2 font-mono text-[11px] text-slate-300">
                      {JSON.stringify(ev.params, null, 2)}
                    </pre>
                  </details>
                ))}
                {(eventsQuery.data?.length ?? 0) === 0 && (
                  <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                    No events recorded for this player in the current 60-day TTL window.
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
