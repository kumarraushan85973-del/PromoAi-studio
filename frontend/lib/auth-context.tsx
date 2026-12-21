'use client';

/**
 * Auth context: holds the session token + user, and exposes login/register/logout.
 * The token lives in localStorage (Phase 1); Phase 6 moves to httpOnly cookies.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AuthSession, PublicUser, LoginInput, RegisterInput } from '@promoai/shared';
import { apiFetch, getToken, setToken, ApiClientError } from './api';

interface AuthContextValue {
  user: PublicUser | null;
  status: 'loading' | 'authenticated' | 'anonymous';
  error: string | null;
  login: (input: LoginInput) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [status, setStatus] = useState<AuthContextValue['status']>('loading');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setStatus('anonymous');
      return;
    }
    let cancelled = false;
    apiFetch<PublicUser>('/auth/me')
      .then((current) => {
        if (cancelled) return;
        setUser(current);
        setStatus('authenticated');
      })
      .catch(() => {
        if (cancelled) return;
        setToken(null);
        setUser(null);
        setStatus('anonymous');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const applySession = useCallback((session: AuthSession) => {
    setToken(session.token);
    setUser(session.user);
    setStatus('authenticated');
    setError(null);
  }, []);

  const login = useCallback(
    async (input: LoginInput) => {
      setError(null);
      try {
        const session = await apiFetch<AuthSession>('/auth/login', { method: 'POST', body: input });
        applySession(session);
      } catch (err) {
        const message = err instanceof ApiClientError ? err.message : 'Unable to sign in';
        setError(message);
        throw err;
      }
    },
    [applySession],
  );

  const register = useCallback(
    async (input: RegisterInput) => {
      setError(null);
      try {
        const session = await apiFetch<AuthSession>('/auth/register', { method: 'POST', body: input });
        applySession(session);
      } catch (err) {
        const message = err instanceof ApiClientError ? err.message : 'Unable to create your account';
        setError(message);
        throw err;
      }
    },
    [applySession],
  );

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    setStatus('anonymous');
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, status, error, login, register, logout }),
    [user, status, error, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
