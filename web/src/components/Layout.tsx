import React, { useState } from "react";
import { NavLink } from "react-router-dom";
import {
  Activity,
  BarChart3,
  Gamepad2,
  Globe2,
  LogOut,
  Menu,
  ScrollText,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useDashboard } from "../context/DashboardContext";
import { TimeRangeKey } from "../types/telemetry";

const NAV_ITEMS = [
  { to: "/", label: "Overview", icon: BarChart3 },
  { to: "/live", label: "Live", icon: Activity },
  { to: "/players", label: "Players", icon: Users },
  { to: "/logs", label: "Logs", icon: ScrollText },
  { to: "/map", label: "Map", icon: Globe2 },
  { to: "/games", label: "Games", icon: Gamepad2 },
];

const TIME_RANGES: Array<{ key: TimeRangeKey; label: string }> = [
  { key: "live", label: "Live" },
  { key: "24h", label: "24h" },
  { key: "7d", label: "7d" },
  { key: "30d", label: "30d" },
];

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, signOutNow } = useAuth();
  const { games, selectedGameId, setSelectedGameId, timeRange, setTimeRange } = useDashboard();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navContent = (
    <nav className="flex flex-col gap-1 p-3">
      {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === "/"}
          onClick={() => setMobileMenuOpen(false)}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
              isActive
                ? "bg-indigo-600/20 text-indigo-300 ring-1 ring-indigo-500/40"
                : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-100"
            }`
          }
        >
          <Icon className="h-4 w-4 shrink-0" />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-800/90 bg-slate-900/50 lg:flex">
        <div className="flex h-14 items-center gap-2.5 border-b border-slate-800 px-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Gamepad2 className="h-4 w-4" />
          </div>
          <span className="font-bold tracking-tight text-slate-100">Game Hub Admin</span>
        </div>
        {navContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-10 flex w-64 flex-col border-r border-slate-800 bg-slate-950">
            <div className="flex h-14 items-center justify-between border-b border-slate-800 px-4">
              <span className="font-bold text-slate-100">Game Hub Admin</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {navContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/90 px-4 py-2.5 backdrop-blur">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="rounded-lg border border-slate-800 p-1.5 text-slate-300 hover:bg-slate-800 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            <select
              value={selectedGameId}
              onChange={(e) => setSelectedGameId(e.target.value)}
              aria-label="Select game"
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-100 outline-none focus:border-indigo-500"
            >
              <option value="all">All games ({games.length})</option>
              {games.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.displayName} {g.enabled ? "" : "(disabled)"}
                </option>
              ))}
            </select>

            <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5">
              {TIME_RANGES.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => setTimeRange(r.key)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    timeRange === r.key
                      ? "bg-indigo-600 text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || "Admin"}
                  className="h-7 w-7 rounded-full border border-slate-700 object-cover"
                />
              ) : (
                <div className="flex h-7 w-7 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold">
                  {(user?.displayName || "A")[0].toUpperCase()}
                </div>
              )}
              <span className="hidden text-xs font-medium text-slate-200 sm:inline">
                {user?.displayName || user?.email || user?.uid.slice(0, 8)}
              </span>
            </div>

            <button
              type="button"
              onClick={() => void signOutNow()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </header>

        <main className="min-w-0 flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
};
