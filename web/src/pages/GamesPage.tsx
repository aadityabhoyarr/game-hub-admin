import React, { useState } from "react";
import { Plus, Power } from "lucide-react";
import { EmptyState, ErrorBanner, LoadingState } from "../components/States";
import { useDashboard } from "../context/DashboardContext";
import { upsertGameConfig } from "../lib/firestoreQueries";
import { GameConfig } from "../types/telemetry";

export const GamesPage: React.FC = () => {
  const { games, isLoadingGames, gamesError, refetchGames } = useDashboard();

  const [gameId, setGameId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [packageName, setPackageName] = useState("");
  const [color, setColor] = useState("#6366f1");
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const hasMahjong = games.some((g) => g.id === "mahjong_tile_match");

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = gameId.trim();
    if (!/^[a-z0-9_-]{2,64}$/.test(cleanId)) {
      setFormError("gameId must be 2–64 lowercase chars (a-z, 0-9, _, -).");
      return;
    }
    if (!displayName.trim()) {
      setFormError("Display Name is required.");
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await upsertGameConfig(
        { id: cleanId, displayName, packageName, color, enabled },
        !games.some((g) => g.id === cleanId)
      );
      setGameId("");
      setDisplayName("");
      setPackageName("");
      refetchGames();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save game.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (game: GameConfig) => {
    try {
      await upsertGameConfig({ ...game, enabled: !game.enabled }, false);
      refetchGames();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to toggle game status.");
    }
  };

  const handleQuickSeedMahjong = async () => {
    setSaving(true);
    setFormError(null);
    try {
      await upsertGameConfig(
        {
          id: "mahjong_tile_match",
          displayName: "Mahjong Tile Match",
          packageName: "com.Rockfall.MahjongTileMatch",
          color: "#f59e0b",
          enabled: true,
        },
        true
      );
      refetchGames();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to register Mahjong Tile Match.");
    } finally {
      setSaving(false);
    }
  };

  if (isLoadingGames) return <LoadingState label="Loading games..." />;

  return (
    <div className="space-y-6">
      {Boolean(gamesError || formError) && <ErrorBanner error={formError ?? gamesError} />}

      {!hasMahjong && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-950/30 p-4 text-xs">
          <div>
            <p className="font-semibold text-amber-200">First Game Quick Setup</p>
            <p className="mt-0.5 text-amber-200/80">
              Register <code>mahjong_tile_match</code> (<code>com.Rockfall.MahjongTileMatch</code>) so{" "}
              <code>ingest</code> accepts telemetry right away.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleQuickSeedMahjong()}
            className="rounded-lg bg-amber-600 px-3.5 py-2 font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
          >
            Register Mahjong Tile Match
          </button>
        </div>
      )}

      {/* Add Game Form */}
      <form
        onSubmit={(e) => void handleCreate(e)}
        className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4"
      >
        <h2 className="text-sm font-semibold text-slate-100">Add or Update Game</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <input
            type="text"
            value={gameId}
            onChange={(e) => setGameId(e.target.value)}
            placeholder="gameId (e.g. mahjong_tile_match)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Display Name"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          <input
            type="text"
            value={packageName}
            onChange={(e) => setPackageName(e.target.value)}
            placeholder="Package (com.company.game)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          <div className="flex items-center gap-3 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs">
            <label className="flex items-center gap-2 text-slate-300">
              <span>Color</span>
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-6 w-8 bg-transparent" />
            </label>
            <label className="ml-auto flex items-center gap-1.5 text-slate-300">
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              <span>Enabled</span>
            </label>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            Save Game
          </button>
        </div>
      </form>

      {/* Games List */}
      {games.length === 0 ? (
        <EmptyState title="No games added yet" subtitle="Use the form above to register your first game." />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {games.map((g) => (
            <div
              key={g.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: g.color }} />
                  <h3 className="truncate text-sm font-semibold text-slate-100">{g.displayName}</h3>
                </div>
                <div className="mt-1 font-mono text-xs text-indigo-300">{g.id}</div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                  {g.packageName || "No package configured"}
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleToggle(g)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  g.enabled
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                    : "border-slate-700 bg-slate-800 text-slate-400 hover:bg-slate-700"
                }`}
              >
                <Power className="h-3.5 w-3.5" />
                {g.enabled ? "Enabled" : "Disabled"}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
