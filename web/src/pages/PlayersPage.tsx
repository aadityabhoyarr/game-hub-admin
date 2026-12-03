import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ColumnDef,
  SortingState,
  VisibilityState,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { ChevronLeft, ChevronRight, Columns3, Download, Search } from "lucide-react";
import { DeviceTierBadge, LabelBadge } from "../components/LabelBadges";
import { PlayerDrawer } from "../components/PlayerDrawer";
import { EmptyState, ErrorBanner, LoadingState } from "../components/States";
import { useDashboard } from "../context/DashboardContext";
import { PlayerCursors, PlayerFilterOptions, fetchPlayersPage } from "../lib/firestoreQueries";
import { downloadCsv, formatLocalTime, formatMicrosUsd, formatRelativeTime, shortId } from "../lib/format";
import { LABEL_FIELDS, PlayerDoc, PlayerLabels } from "../types/telemetry";

export const PlayersPage: React.FC = () => {
  const { activeGameIds, getGameMeta, isLoadingGames } = useDashboard();

  const [search, setSearch] = useState("");
  const [country, setCountry] = useState("");
  const [deviceTier, setDeviceTier] = useState("");
  const [labelKey, setLabelKey] = useState<keyof PlayerLabels | "">("");
  const [labelValue, setLabelValue] = useState("");
  const [lastSeenHours, setLastSeenHours] = useState<number | null>(null);

  const [cursorStack, setCursorStack] = useState<PlayerCursors[]>([{}]);
  const [pageIndex, setPageIndex] = useState(0);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [showColPicker, setShowColPicker] = useState(false);
  const [selectedPlayer, setSelectedPlayer] = useState<PlayerDoc | null>(null);

  const filters: PlayerFilterOptions = useMemo(
    () => ({
      country: country.trim(),
      deviceTier,
      labelKey,
      labelValue: labelValue.trim(),
      lastSeenHours,
    }),
    [country, deviceTier, labelKey, labelValue, lastSeenHours]
  );

  const currentCursors = cursorStack[pageIndex] ?? {};

  const resetPagination = () => {
    setPageIndex(0);
    setCursorStack([{}]);
  };

  const queryRes = useQuery({
    queryKey: ["players", activeGameIds, filters, pageIndex],
    queryFn: () => fetchPlayersPage(activeGameIds, filters, currentCursors, 50),
    enabled: activeGameIds.length > 0,
    staleTime: 20_000,
  });

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = queryRes.data?.rows ?? [];
    if (!q) return list;
    return list.filter(
      (p) =>
        p.playerId.toLowerCase().includes(q) ||
        p.city.toLowerCase().includes(q) ||
        p.country.toLowerCase().includes(q) ||
        p.deviceModel.toLowerCase().includes(q) ||
        p.os.toLowerCase().includes(q)
    );
  }, [queryRes.data?.rows, search]);

  const columns = useMemo<ColumnDef<PlayerDoc>[]>(
    () => [
      {
        id: "shortId",
        header: "Player ID",
        accessorKey: "playerId",
        cell: ({ row }) => (
          <div>
            <span className="font-mono text-indigo-300" title={row.original.playerId}>
              {shortId(row.original.playerId, 8)}
            </span>
            <div className="text-[10px] text-slate-500">{getGameMeta(row.original.gameId).displayName}</div>
          </div>
        ),
      },
      { header: "Country", accessorKey: "country" },
      { header: "City", accessorKey: "city" },
      { header: "Device Model", accessorKey: "deviceModel" },
      {
        header: "Tier",
        accessorKey: "deviceTier",
        cell: ({ row }) => <DeviceTierBadge tier={row.original.deviceTier} />,
      },
      {
        id: "os",
        header: "OS",
        accessorFn: (row) => `${row.os} ${row.osVersion}`.trim(),
      },
      { header: "App Ver", accessorKey: "appVersion" },
      {
        header: "First Seen",
        accessorFn: (row) => row.firstSeen?.getTime() ?? 0,
        id: "firstSeen",
        cell: ({ row }) => (
          <span title={formatLocalTime(row.original.firstSeen)}>{formatRelativeTime(row.original.firstSeen)}</span>
        ),
      },
      {
        header: "Last Seen",
        accessorFn: (row) => row.lastSeen?.getTime() ?? 0,
        id: "lastSeen",
        cell: ({ row }) => (
          <span title={formatLocalTime(row.original.lastSeen)}>{formatRelativeTime(row.original.lastSeen)}</span>
        ),
      },
      { header: "Sessions", accessorKey: "sessionIndex" },
      {
        id: "wins",
        header: "Wins",
        accessorFn: (row) => row.totals?.wins ?? 0,
      },
      {
        id: "adRev",
        header: "Lifetime Ad Rev",
        accessorFn: (row) => row.totals?.adRevMicros ?? 0,
        cell: ({ row }) => (
          <span className="font-medium text-emerald-300">
            {formatMicrosUsd(row.original.totals?.adRevMicros ?? 0)}
          </span>
        ),
      },
      ...LABEL_FIELDS.map<ColumnDef<PlayerDoc>>(({ key, label }) => ({
        id: `label_${key}`,
        header: label,
        accessorFn: (row) => row.labels[key],
        cell: ({ row }) => <LabelBadge field={key} value={row.original.labels[key]} />,
      })),
    ],
    [getGameMeta]
  );

  const table = useReactTable({
    data: filteredRows,
    columns,
    state: { sorting, columnVisibility },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const handleExportCsv = () => {
    const headers = [
      "playerId",
      "gameId",
      "country",
      "city",
      "deviceModel",
      "deviceTier",
      "os",
      "appVersion",
      "firstSeen",
      "lastSeen",
      "sessions",
      "wins",
      "adRevMicros",
      ...LABEL_FIELDS.map((f) => f.key),
    ];
    const rows = filteredRows.map((p) => [
      p.playerId,
      p.gameId,
      p.country,
      p.city,
      p.deviceModel,
      p.deviceTier,
      `${p.os} ${p.osVersion}`.trim(),
      p.appVersion,
      p.firstSeen?.toISOString() ?? "",
      p.lastSeen?.toISOString() ?? "",
      p.sessionIndex,
      p.totals?.wins ?? 0,
      p.totals?.adRevMicros ?? 0,
      ...LABEL_FIELDS.map((f) => p.labels[f.key]),
    ]);
    downloadCsv("players-export.csv", headers, rows);
  };

  if (isLoadingGames) return <LoadingState />;

  return (
    <div className="space-y-4">
      {/* Filters & Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, city, device..."
              className="w-48 rounded-lg border border-slate-700 bg-slate-950 py-1.5 pr-3 pl-8 text-xs text-slate-100 outline-none focus:border-indigo-500"
            />
          </div>

          <input
            type="text"
            value={country}
            maxLength={2}
            onChange={(e) => {
              setCountry(e.target.value.toUpperCase());
              resetPagination();
            }}
            placeholder="Country (IN, US)"
            className="w-28 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 uppercase outline-none focus:border-indigo-500"
          />

          <select
            value={deviceTier}
            onChange={(e) => {
              setDeviceTier(e.target.value);
              resetPagination();
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none"
          >
            <option value="">All tiers</option>
            <option value="low">low</option>
            <option value="mid">mid</option>
            <option value="high">high</option>
          </select>

          <select
            value={labelKey}
            onChange={(e) => {
              setLabelKey(e.target.value as keyof PlayerLabels | "");
              setLabelValue("");
              resetPagination();
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none"
          >
            <option value="">Label filter...</option>
            <option value="churn_risk">churn_risk</option>
            <option value="frustration">frustration</option>
            <option value="ltv_bucket">ltv_bucket</option>
            <option value="ad_tier">ad_tier</option>
            <option value="skill_tier">skill_tier</option>
          </select>

          {labelKey && (
            <input
              type="text"
              value={labelValue}
              onChange={(e) => {
                setLabelValue(e.target.value);
                resetPagination();
              }}
              placeholder="Value (high, B1...)"
              className="w-32 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
            />
          )}

          <select
            value={lastSeenHours ?? ""}
            onChange={(e) => {
              setLastSeenHours(e.target.value ? Number(e.target.value) : null);
              resetPagination();
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none"
          >
            <option value="">Any last seen</option>
            <option value="24">Last 24h</option>
            <option value="168">Last 7d</option>
            <option value="720">Last 30d</option>
          </select>
        </div>

        <div className="relative flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowColPicker((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <Columns3 className="h-3.5 w-3.5" />
            Columns
          </button>

          {showColPicker && (
            <div className="absolute top-10 right-24 z-30 w-52 rounded-xl border border-slate-700 bg-slate-900 p-2.5 shadow-xl">
              <div className="mb-1.5 text-[11px] font-semibold text-slate-400 uppercase">Toggle columns</div>
              <div className="max-h-60 space-y-1 overflow-y-auto text-xs">
                {table.getAllLeafColumns().map((col) => (
                  <label key={col.id} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-slate-800">
                    <input
                      type="checkbox"
                      checked={col.getIsVisible()}
                      onChange={col.getToggleVisibilityHandler()}
                    />
                    <span>{String(col.columnDef.header)}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-600/20 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-600/35 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </button>
        </div>
      </div>

      {queryRes.error && <ErrorBanner error={queryRes.error} onRetry={() => void queryRes.refetch()} />}

      {queryRes.isLoading ? (
        <LoadingState label="Querying players..." />
      ) : filteredRows.length === 0 ? (
        <EmptyState title="No players match current filters" subtitle="Try clearing filters or wait for ingest traffic." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
          <table className="min-w-full divide-y divide-slate-800 text-left text-xs">
            <thead className="bg-slate-900 text-slate-400">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((header) => (
                    <th
                      key={header.id}
                      onClick={header.column.getToggleSortingHandler()}
                      className="cursor-pointer px-3 py-3 font-semibold whitespace-nowrap select-none hover:text-slate-200"
                    >
                      {flexRender(header.column.columnDef.header, header.getContext())}
                      {header.column.getIsSorted() === "asc" ? " ▲" : header.column.getIsSorted() === "desc" ? " ▼" : ""}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-slate-200">
              {table.getRowModel().rows.map((row) => (
                <tr
                  key={`${row.original.gameId}:${row.original.playerId}`}
                  onClick={() => setSelectedPlayer(row.original)}
                  className="cursor-pointer transition hover:bg-indigo-950/35"
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="px-3 py-2.5 whitespace-nowrap">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Cursor Pagination Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span>
          Page {pageIndex + 1} · Total matching: ~{(queryRes.data?.totalApprox ?? 0).toLocaleString()} players (50/page)
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={pageIndex === 0}
            onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-slate-200 hover:bg-slate-800 disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Prev
          </button>
          <button
            type="button"
            disabled={!queryRes.data?.hasMore}
            onClick={() => {
              if (!queryRes.data) return;
              setCursorStack((prev) => {
                const next = prev.slice(0, pageIndex + 1);
                next.push(queryRes.data!.nextCursors);
                return next;
              });
              setPageIndex((p) => p + 1);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-slate-200 hover:bg-slate-800 disabled:opacity-40"
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <PlayerDrawer
        player={selectedPlayer}
        onClose={() => setSelectedPlayer(null)}
        onPlayerDeleted={() => void queryRes.refetch()}
      />
    </div>
  );
};
