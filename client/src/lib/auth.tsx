import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getToken, setToken, setOnAuthLost } from './api.ts';

export type Role = 'admin' | 'manager' | 'cashier';
export interface User {
  id: number;
  username: string;
  full_name: string;
  role: Role;
  counter: string;
  must_change_password: number;
}

const RANK: Record<Role, number> = { cashier: 1, manager: 2, admin: 3 };
export const atLeast = (u: User | null | undefined, min: Role) => !!u && RANK[u.role] >= RANK[min];

interface AuthCtx {
  user: User | null;
  ready: boolean;
  login: (username: string, password: string, counter: string) => Promise<User>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}
const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const qc = useQueryClient();

  const refresh = async () => {
    if (!getToken()) {
      setUser(null);
      return;
    }
    try {
      const r = await api.get<{ user: User }>('/auth/me');
      setUser(r.user);
    } catch {
      setToken(null);
      setUser(null);
    }
  };

  useEffect(() => {
    setOnAuthLost(() => {
      setToken(null);
      setUser(null);
    });
    refresh().finally(() => setReady(true));
  }, []);

  const login = async (username: string, password: string, counter: string) => {
    const r = await api.post<{ token: string; user: User }>('/auth/login', { username, password, counter });
    setToken(r.token);
    qc.clear();
    setUser(r.user);
    return r.user;
  };
  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      /* ignore */
    }
    setToken(null);
    qc.clear();
    setUser(null);
  };

  return <Ctx.Provider value={{ user, ready, login, logout, refresh }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

/** Shop name/address (public, also works on the login screen). Keeps the window title in sync. */
export function useShop() {
  const q = useQuery({ queryKey: ['shop'], queryFn: () => api.get<{ name: string; address: string; phone: string }>('/shop'), staleTime: 60_000 });
  useEffect(() => {
    if (q.data?.name) document.title = q.data.name;
  }, [q.data?.name]);
  return q.data;
}

export function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: () => api.get<Record<string, string>>('/settings'), staleTime: 60_000 });
}
