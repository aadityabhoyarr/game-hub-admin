import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { LoginView } from "./components/LoginView";
import { LoadingState } from "./components/States";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { DashboardProvider } from "./context/DashboardContext";
import { GamesPage } from "./pages/GamesPage";
import { LivePage } from "./pages/LivePage";
import { LogsPage } from "./pages/LogsPage";
import { MapPage } from "./pages/MapPage";
import { OverviewPage } from "./pages/OverviewPage";
import { PlayersPage } from "./pages/PlayersPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const AdminGate: React.FC = () => {
  const { status } = useAuth();

  if (status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6">
        <LoadingState label="Checking GitHub Admin session..." />
      </div>
    );
  }

  if (status !== "admin") {
    return <LoginView />;
  }

  return (
    <DashboardProvider>
      <Layout>
        <Routes>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/live" element={<LivePage />} />
          <Route path="/players" element={<PlayersPage />} />
          <Route path="/logs" element={<LogsPage />} />
          <Route path="/map" element={<MapPage />} />
          <Route path="/games" element={<GamesPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
    </DashboardProvider>
  );
};

export const App: React.FC = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <HashRouter>
        <AdminGate />
      </HashRouter>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
