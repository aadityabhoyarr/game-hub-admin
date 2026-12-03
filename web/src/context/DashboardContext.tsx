import React, { createContext, useContext, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchGames } from "../lib/firestoreQueries";
import { GameConfig, TimeRangeKey } from "../types/telemetry";
import { useAuth } from "./AuthContext";

interface DashboardContextValue {
  games: GameConfig[];
  isLoadingGames: boolean;
  gamesError: unknown;
  selectedGameId: string;
  setSelectedGameId: (id: string) => void;
  activeGameIds: string[];
  timeRange: TimeRangeKey;
  setTimeRange: (range: TimeRangeKey) => void;
  getGameMeta: (gameId: string) => GameConfig;
  refetchGames: () => void;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

export const DashboardProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { status } = useAuth();
  const [selectedGameId, setSelectedGameId] = useState<string>("all");
  const [timeRange, setTimeRange] = useState<TimeRangeKey>("7d");

  const {
    data: games = [],
    isLoading: isLoadingGames,
    error: gamesError,
    refetch,
  } = useQuery({
    queryKey: ["games"],
    queryFn: fetchGames,
    enabled: status === "admin",
    staleTime: 60_000,
  });

  const activeGameIds = useMemo(() => {
    if (games.length === 0) return [];
    if (selectedGameId === "all") return games.map((g) => g.id);
    return games.some((g) => g.id === selectedGameId) ? [selectedGameId] : games.map((g) => g.id);
  }, [games, selectedGameId]);

  const gameMap = useMemo(() => {
    const map = new Map<string, GameConfig>();
    for (const g of games) {
      map.set(g.id, g);
    }
    return map;
  }, [games]);

  const getGameMeta = (gameId: string): GameConfig =>
    gameMap.get(gameId) ?? {
      id: gameId,
      displayName: gameId,
      packageName: "",
      enabled: true,
      color: "#6366f1",
    };

  return (
    <DashboardContext.Provider
      value={{
        games,
        isLoadingGames,
        gamesError,
        selectedGameId,
        setSelectedGameId,
        activeGameIds,
        timeRange,
        setTimeRange,
        getGameMeta,
        refetchGames: () => void refetch(),
      }}
    >
      {children}
    </DashboardContext.Provider>
  );
};

export function useDashboard(): DashboardContextValue {
  const ctx = useContext(DashboardContext);
  if (!ctx) throw new Error("useDashboard must be used inside DashboardProvider");
  return ctx;
}
