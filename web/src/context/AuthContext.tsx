import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  User,
  getIdTokenResult,
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from "firebase/auth";
import { auth, githubProvider, isFirebaseConfigured } from "../lib/firebase";

const SESSION_STARTED_STORAGE_KEY = "game_hub_admin_session_start_ms";
const MAX_SESSION_MS = 12 * 60 * 60 * 1000;

export type AuthStatus = "loading" | "signed_out" | "denied" | "admin";

interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  errorMessage: string | null;
  sessionExpiresAt: number | null;
  signInWithGitHub: () => Promise<void>;
  signOutNow: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isMobileOrRestrictedPopup(): boolean {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [status, setStatus] = useState<AuthStatus>(isFirebaseConfigured ? "loading" : "signed_out");
  const [user, setUser] = useState<User | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null);
  const autoLogoutTimerRef = useRef<number | null>(null);

  const clearAutoLogout = useCallback(() => {
    if (autoLogoutTimerRef.current !== null) {
      window.clearTimeout(autoLogoutTimerRef.current);
      autoLogoutTimerRef.current = null;
    }
  }, []);

  const signOutNow = useCallback(async () => {
    clearAutoLogout();
    localStorage.removeItem(SESSION_STARTED_STORAGE_KEY);
    setSessionExpiresAt(null);
    setUser(null);
    if (auth) {
      await signOut(auth);
    }
    setStatus("signed_out");
  }, [clearAutoLogout]);

  const scheduleSessionTimeout = useCallback(
    (startedMs: number) => {
      clearAutoLogout();
      const expiresAt = startedMs + MAX_SESSION_MS;
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        void signOutNow();
        return;
      }
      setSessionExpiresAt(expiresAt);
      autoLogoutTimerRef.current = window.setTimeout(() => {
        setErrorMessage("Session expired after 12 hours. Please sign in again.");
        void signOutNow();
      }, remaining);
    },
    [clearAutoLogout, signOutNow]
  );

  useEffect(() => {
    if (!auth) {
      setStatus("signed_out");
      return;
    }

    // Complete pending mobile redirect flow if returning from GitHub OAuth.
    getRedirectResult(auth).catch((err: unknown) => {
      const code = (err as { code?: string })?.code ?? "";
      if (code && code !== "auth/no-current-user") {
        setErrorMessage((err as Error)?.message || "GitHub redirect sign-in failed.");
      }
    });

    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      clearAutoLogout();

      if (!nextUser) {
        setUser(null);
        setSessionExpiresAt(null);
        setStatus((prev) => (prev === "denied" ? "denied" : "signed_out"));
        return;
      }

      setStatus("loading");
      try {
        // Force refresh claims so newly applied set-admin claims are recognized cleanly.
        const tokenResult = await getIdTokenResult(nextUser, true);
        const isAdmin = tokenResult.claims?.admin === true;

        if (!isAdmin) {
          localStorage.removeItem(SESSION_STARTED_STORAGE_KEY);
          setUser(null);
          setSessionExpiresAt(null);
          setErrorMessage(
            `Access denied for UID "${nextUser.uid}". Admin custom claim (admin: true) is required.`
          );
          setStatus("denied");
          await signOut(auth!);
          return;
        }

        const now = Date.now();
        const storedRaw = localStorage.getItem(SESSION_STARTED_STORAGE_KEY);
        const storedStart = storedRaw ? Number(storedRaw) : NaN;
        const effectiveStart =
          Number.isFinite(storedStart) && storedStart > 0 && now - storedStart < MAX_SESSION_MS
            ? storedStart
            : now;

        if (Number.isFinite(storedStart) && now - storedStart >= MAX_SESSION_MS) {
          localStorage.removeItem(SESSION_STARTED_STORAGE_KEY);
          setErrorMessage("12-hour session limit reached. Please sign in again.");
          await signOut(auth!);
          setStatus("signed_out");
          return;
        }

        localStorage.setItem(SESSION_STARTED_STORAGE_KEY, String(effectiveStart));
        setErrorMessage(null);
        setUser(nextUser);
        setStatus("admin");
        scheduleSessionTimeout(effectiveStart);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to verify admin token.");
        setStatus("denied");
        if (auth) await signOut(auth);
      }
    });

    return () => {
      clearAutoLogout();
      unsubscribe();
    };
  }, [clearAutoLogout, scheduleSessionTimeout]);

  const signInWithGitHub = useCallback(async () => {
    if (!auth) return;
    setErrorMessage(null);
    setStatus("loading");
    localStorage.removeItem(SESSION_STARTED_STORAGE_KEY);

    if (isMobileOrRestrictedPopup()) {
      await signInWithRedirect(auth, githubProvider);
      return;
    }

    try {
      await signInWithPopup(auth, githubProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? "";
      if (
        code === "auth/popup-blocked" ||
        code === "auth/popup-closed-by-user" ||
        code === "auth/operation-not-supported-in-this-browser"
      ) {
        if (code === "auth/popup-closed-by-user") {
          setStatus("signed_out");
          return;
        }
        await signInWithRedirect(auth, githubProvider);
        return;
      }
      setErrorMessage(err instanceof Error ? err.message : "Sign-in failed.");
      setStatus("signed_out");
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        status,
        user,
        errorMessage,
        sessionExpiresAt,
        signInWithGitHub,
        signOutNow,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
