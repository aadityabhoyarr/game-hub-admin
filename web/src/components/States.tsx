import React from "react";
import { AlertTriangle, Inbox, Loader2 } from "lucide-react";

export const LoadingState: React.FC<{ label?: string }> = ({ label = "Loading telemetry..." }) => (
  <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-slate-400">
    <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
    <span className="text-sm">{label}</span>
  </div>
);

export const EmptyState: React.FC<{ title: string; subtitle?: string; action?: React.ReactNode }> = ({
  title,
  subtitle,
  action,
}) => (
  <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-900/30 p-10 text-center">
    <Inbox className="h-8 w-8 text-slate-600" />
    <h3 className="text-sm font-semibold text-slate-200">{title}</h3>
    {subtitle && <p className="max-w-md text-xs text-slate-400">{subtitle}</p>}
    {action && <div className="mt-2">{action}</div>}
  </div>
);

export const ErrorBanner: React.FC<{ error: unknown; onRetry?: () => void }> = ({ error, onRetry }) => {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Unexpected Firestore error";

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
      <div className="flex items-center gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg border border-rose-400/30 bg-rose-900/40 px-3 py-1 text-xs font-medium text-rose-100 hover:bg-rose-900/70"
        >
          Retry
        </button>
      )}
    </div>
  );
};
