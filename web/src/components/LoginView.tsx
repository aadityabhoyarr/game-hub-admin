import React from "react";
import { AlertCircle, Gamepad2, ShieldAlert } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { isFirebaseConfigured } from "../lib/firebase";

const GitHubMark: React.FC<{ className?: string }> = ({ className = "h-4 w-4" }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12Z" />
  </svg>
);

export const LoginView: React.FC = () => {
  const { status, errorMessage, signInWithGitHub } = useAuth();

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-8 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400">
            <Gamepad2 className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-100">Game Hub Admin</h1>
            <p className="text-xs text-slate-400">Private multi-game telemetry & live operations</p>
          </div>
        </div>

        {!isFirebaseConfigured && (
          <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-950/40 p-3.5 text-xs text-amber-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <p className="font-semibold">Firebase Web Config Not Injected</p>
              <p className="mt-1 text-amber-200/80">
                Set <code className="font-mono">VITE_FIREBASE_*</code> repository variables in GitHub Actions (or{" "}
                <code className="font-mono">web/.env.local</code> for local dev) and rebuild.
              </p>
            </div>
          </div>
        )}

        {status === "denied" && (
          <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-950/50 p-3.5 text-xs text-rose-200">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div>
              <p className="font-semibold">Access denied</p>
              <p className="mt-1 text-rose-200/85">
                {errorMessage ||
                  "Only accounts with the custom claim admin: true can access Game Hub Admin. You have been signed out."}
              </p>
            </div>
          </div>
        )}

        {status !== "denied" && errorMessage && (
          <div className="mt-6 rounded-xl border border-rose-500/40 bg-rose-950/40 p-3 text-xs text-rose-200">
            {errorMessage}
          </div>
        )}

        <button
          type="button"
          disabled={!isFirebaseConfigured || status === "loading"}
          onClick={() => void signInWithGitHub()}
          className="mt-6 flex w-full items-center justify-center gap-2.5 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <GitHubMark className="h-4 w-4" />
          {status === "loading" ? "Verifying session..." : "Sign in with GitHub"}
        </button>

        <p className="mt-5 text-center text-[11px] text-slate-500">
          Sessions auto-expire after 12 hours. Firestore enforces admin custom-claim authorization server-side.
        </p>
      </div>
    </div>
  );
};
