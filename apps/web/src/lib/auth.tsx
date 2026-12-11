'use client';

import type { LoginResult, PublicUser, SessionInfo } from '@enviro/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, onSession, refreshSession, setAccessToken } from './api';

type Status = 'loading' | 'signedOut' | 'signedIn';

interface AuthState {
  status: Status;
  user: PublicUser | null;
  mfaSetupRequired: boolean;
  login: (email: string, password: string) => Promise<LoginResult>;
  verifyMfa: (mfaToken: string, code: string) => Promise<void>;
  applySession: (s: Pick<SessionInfo, 'accessToken' | 'user' | 'mfaSetupRequired'>) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<PublicUser | null>(null);
  const [mfaSetupRequired, setMfaSetupRequired] = useState(false);

  const applySession = useCallback((s: Pick<SessionInfo, 'accessToken' | 'user' | 'mfaSetupRequired'> | null) => {
    if (!s) {
      setAccessToken(null);
      setUser(null);
      setMfaSetupRequired(false);
      setStatus('signedOut');
      return;
    }
    setAccessToken(s.accessToken);
    setUser(s.user);
    setMfaSetupRequired(s.mfaSetupRequired);
    setStatus('signedIn');
  }, []);

  useEffect(() => {
    onSession(applySession);
    void refreshSession().then((s) => {
      if (!s) applySession(null);
    });
  }, [applySession]);

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await api<LoginResult>('/auth/login', { method: 'POST', json: { email, password } });
      if (!('mfaRequired' in result)) applySession(result);
      return result;
    },
    [applySession],
  );

  const verifyMfa = useCallback(
    async (mfaToken: string, code: string) => {
      applySession(await api<SessionInfo>('/auth/mfa/verify', { method: 'POST', json: { mfaToken, code } }));
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      applySession(null);
    }
  }, [applySession]);

  const value = useMemo(
    () => ({ status, user, mfaSetupRequired, login, verifyMfa, applySession, logout }),
    [status, user, mfaSetupRequired, login, verifyMfa, applySession, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
