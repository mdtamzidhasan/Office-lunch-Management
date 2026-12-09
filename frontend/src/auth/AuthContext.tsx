import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, setSessionLostHandler } from '../lib/api';
import type { User } from '../lib/types';

interface AuthValue {
  user: User | null;
  loading: boolean;
  /** true when a signed-in session died (expiry or deactivation) so the login page can say so */
  sessionEnded: boolean;
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  /** reload the signed-in user (after editing their own profile) */
  refresh: () => Promise<void>;
  /** UI convenience only. The server enforces every permission. */
  can: (permission: string) => boolean;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionEnded, setSessionEnded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .get<User>('/auth/me')
      .then((res) => !cancelled && setUser(res.data))
      .catch(() => !cancelled && setUser(null))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setSessionLostHandler(() => {
      setUser((current) => {
        if (current) setSessionEnded(true);
        return null;
      });
    });
    return () => setSessionLostHandler(null);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api.post<User>('/auth/login', { email, password });
    setSessionEnded(false);
    setUser(res.data);
    return res.data;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch (e) {
      // Already signed out on the server is fine; anything else still ends the local session.
      if (!(e instanceof ApiError)) throw e;
    }
    setSessionEnded(false);
    setUser(null);
  }, []);

  const refresh = useCallback(async () => {
    const res = await api.get<User>('/auth/me');
    setUser(res.data);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      loading,
      sessionEnded,
      login,
      logout,
      refresh,
      can: (permission) => user?.permissions?.includes(permission) ?? false,
    }),
    [user, loading, sessionEnded, login, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
