"use client";

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  type ReactNode,
} from "react";

interface AuthState {
  authenticated: boolean;
  email: string | null;
  loading: boolean;
}

interface AuthContextValue extends AuthState {
  login: () => void;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    authenticated: false,
    email: null,
    loading: true,
  });

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/status");
      const data = await res.json();
      setState({
        authenticated: data.authenticated ?? false,
        email: data.email ?? null,
        loading: false,
      });
    } catch {
      setState({ authenticated: false, email: null, loading: false });
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const login = useCallback(async () => {
    let authUrl: string;
    try {
      const res = await fetch("/api/drive/auth");
      const data = await res.json();
      authUrl = data.url;
      if (!authUrl) return;
    } catch {
      return;
    }

    const w = window.open(authUrl, "_blank", "width=600,height=700");

    const interval = setInterval(async () => {
      try {
        const res = await fetch("/api/auth/status");
        const data = await res.json();
        if (data.authenticated) {
          clearInterval(interval);
          setState({
            authenticated: true,
            email: data.email ?? null,
            loading: false,
          });
          w?.close();
        }
      } catch {
        /* polling */
      }
    }, 2000);

    setTimeout(() => clearInterval(interval), 120_000);
  }, []);

  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setState({ authenticated: false, email: null, loading: false });
  }, []);

  return (
    <AuthContext.Provider value={{ ...state, login, logout, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
