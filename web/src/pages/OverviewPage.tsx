import React, { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format, subDays } from "date-fns";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity, Clock, DollarSign, Play, UserPlus, Users } from "lucide-react";
import { EmptyState, ErrorBanner, LoadingState } from "../components/States";
import { useDashboard } from "../context/DashboardContext";
import { fetchDailyRange, fetchOnlineCount } from "../lib/firestoreQueries";
import { formatDurationSeconds, formatMicrosUsd } from "../lib/format";

export const OverviewPage: React.FC = () => {
  const { activeGameIds, isLoadingGames } = useDashboard();
  const [cutoffMs, setCutoffMs] = useState<number>(() => Date.now() - 2 * 60 * 1000);

  useEffect(() => {
    const id = window.setInterval(() => setCutoffMs(Date.now() - 2 * 60 * 1000), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const dailyQuery = useQuery({
    queryKey: ["daily-overview", activeGameIds],
    queryFn: () => fetchDailyRange(activeGameIds, 14),
    enabled: activeGameIds.length > 0,
    staleTime: 60_000,
  });

  const onlineQuery = useQuery({
    queryKey: ["online-count", activeGameIds, Math.floor(cutoffMs / 30_000)],
    queryFn: () => fetchOnlineCount(activeGameIds, cutoffMs),
    enabled: activeGameIds.length > 0,
    staleTime: 25_000,
  });

  const todayKey = format(new Date(), "yyyy-MM-dd");

  const aggregated = useMemo(() => {
    const docs = dailyQuery.data ?? [];
    const byDate = new Map<
      string,
      {
        date: string;
        shortDate: string;
        activePlayers: number;
        newPlayers: number;
        returningPlayers: number;
        sessions: number;
        adRevUsd: number;
      }
    >();

    // Pre-seed 14 continuous UTC dates so charts stay gap-free.
    for (let i = 13; i >= 0; i--) {
      const d = subDays(new Date(), i);
      const key = format(d, "yyyy-MM-dd");
      byDate.set(key, {
        date: key,
        shortDate: format(d, "MMM d"),
        activePlayers: 0,
        newPlayers: 0,
        returningPlayers: 0,
        sessions: 0,
        adRevUsd: 0,
      });
    }

    const countryTotals = new Map<string, number>();
    const eventTotals = new Map<string, number>();

    let todayActive = 0;
    let todayNew = 0;
    let todaySessions = 0;
    let todayRevMicros = 0;
    let todayDurSum = 0;
    let todayDurCount = 0;

    for (const doc of docs) {
      const slot = byDate.get(doc.date);
      if (slot) {
        slot.activePlayers += doc.activePlayers;
        slot.newPlayers += doc.newPlayers;
        slot.returningPlayers = Math.max(0, slot.activePlayers - slot.newPlayers);
        slot.sessions += doc.sessions;
        slot.adRevUsd += doc.adRevMicros / 1_000_000;
      }

      if (doc.date === todayKey) {
        todayActive += doc.activePlayers;
        todayNew += doc.newPlayers;
        todaySessions += doc.sessions;
        todayRevMicros += doc.adRevMicros;
        todayDurSum += doc.sessionDurationSumS;
        todayDurCount += doc.sessionDurationCount;
      }

      for (const [country, val] of Object.entries(doc.byCountry)) {
        countryTotals.set(country, (countryTotals.get(country) ?? 0) + val);
      }

      for (const [evName, val] of Object.entries(doc.eventCounts)) {
        eventTotals.set(evName, (eventTotals.get(evName) ?? 0) + val);
      }
    }

    const series = Array.from(byDate.values()).map((d) => ({
      ...d,
      adRevUsd: Number(d.adRevUsd.toFixed(4)),
    }));

    const topCountries = Array.from(countryTotals.entries())
      .map(([country, players]) => ({ country, players }))
      .sort((a, b) => b.players - a.players)
      .slice(0, 8);

    const topEvents = Array.from(eventTotals.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    const avgSessionS = todayDurCount > 0 ? todayDurSum / todayDurCount : 0;

    return {
      series,
      topCountries,
      topEvents,
      todayActive,
      todayNew,
      todaySessions,
      todayRevMicros,
      avgSessionS,
    };
  }, [dailyQuery.data, todayKey]);

  if (isLoadingGames || (dailyQuery.isLoading && activeGameIds.length > 0)) {
    return <LoadingState label="Loading daily KPI aggregates..." />;
  }

  if (activeGameIds.length === 0) {
    return (
      <EmptyState
        title="No games configured yet"
        subtitle="Go to the Games page to register mahjong_tile_match or another game."
      />
    );
  }

  if (dailyQuery.error) {
    return <ErrorBanner error={dailyQuery.error} onRetry={() => void dailyQuery.refetch()} />;
  }

  const kpis = [
    {
      label: "Online now",
      value: String(onlineQuery.data ?? 0),
      sub: "Active in last 2m",
      icon: Activity,
      tone: "text-emerald-400 bg-emerald-500/15",
    },
    {
      label: "Active today",
      value: aggregated.todayActive.toLocaleString(),
      sub: todayKey,
      icon: Users,
      tone: "text-indigo-400 bg-indigo-500/15",
    },
    {
      label: "New players today",
      value: aggregated.todayNew.toLocaleString(),
      sub: "First seen UTC",
      icon: UserPlus,
      tone: "text-sky-400 bg-sky-500/15",
    },
    {
      label: "Sessions today",
      value: aggregated.todaySessions.toLocaleString(),
      sub: "Daily aggregate",
      icon: Play,
      tone: "text-violet-400 bg-violet-500/15",
    },
    {
      label: "Ad revenue today",
      value: formatMicrosUsd(aggregated.todayRevMicros),
      sub: "From ad_paid micros",
      icon: DollarSign,
      tone: "text-amber-400 bg-amber-500/15",
    },
    {
      label: "Avg session length",
      value: formatDurationSeconds(aggregated.avgSessionS),
      sub: "Today's summaries",
      icon: Clock,
      tone: "text-cyan-400 bg-cyan-500/15",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {kpis.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-xl border border-slate-800/90 bg-slate-900/60 p-4 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-400">{card.label}</span>
                <span className={`rounded-lg p-1.5 ${card.tone}`}>
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold tracking-tight text-slate-100">{card.value}</div>
              <div className="mt-1 text-[11px] text-slate-500">{card.sub}</div>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="DAU (14 days)">
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={aggregated.series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="shortDate" stroke="#64748b" fontSize={11} />
              <YAxis stroke="#64748b" fontSize={11} allowDecimals={false} />
              <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", fontSize: 12 }} />
              <Area
                type="monotone"
                dataKey="activePlayers"
                name="Active Players"
                stroke="#818cf8"
                fill="#4f46e5"
                fillOpacity={0.25}
              />
            </AreaChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="New vs Returning (14 days)">
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={aggregated.series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="shortDate" stroke="#64748b" fontSize={11} />
              <YAxis stroke="#64748b" fontSize={11} allowDecimals={false} />
              <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", fontSize: 12 }} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="newPlayers" name="New" stackId="a" fill="#38bdf8" />
              <Bar dataKey="returningPlayers" name="Returning" stackId="a" fill="#6366f1" />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Ad Revenue USD (14 days)">
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={aggregated.series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="shortDate" stroke="#64748b" fontSize={11} />
              <YAxis stroke="#64748b" fontSize={11} />
              <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", fontSize: 12 }} />
              <Area
                type="monotone"
                dataKey="adRevUsd"
                name="Revenue (USD)"
                stroke="#f59e0b"
                fill="#d97706"
                fillOpacity={0.25}
              />
            </AreaChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Top Countries (14 days)">
          {aggregated.topCountries.length === 0 ? (
            <EmptyState title="No country aggregates yet" />
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={aggregated.topCountries} layout="vertical" margin={{ left: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis type="number" stroke="#64748b" fontSize={11} allowDecimals={false} />
                <YAxis type="category" dataKey="country" stroke="#94a3b8" fontSize={11} width={48} />
                <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", fontSize: 12 }} />
                <Bar dataKey="players" name="Active player-days" fill="#10b981" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
      </div>

      <ChartCard title="Top Events (14 days)">
        {aggregated.topEvents.length === 0 ? (
          <EmptyState title="No events recorded yet" />
        ) : (
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={aggregated.topEvents}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} />
              <YAxis stroke="#64748b" fontSize={11} allowDecimals={false} />
              <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", fontSize: 12 }} />
              <Bar dataKey="count" name="Events" fill="#a855f7" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </ChartCard>
    </div>
  );
};

const ChartCard: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="rounded-xl border border-slate-800/90 bg-slate-900/50 p-4">
    <h2 className="mb-3 text-sm font-semibold text-slate-200">{title}</h2>
    {children}
  </section>
);
