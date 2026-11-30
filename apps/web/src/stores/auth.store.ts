import { create } from 'zustand';
import { subscribeWithSelector, persist } from 'zustand/middleware';
import type { User, LoginRequest, RegisterRequest } from '@tinkergyan/shared-types';
import { api } from '../services/api';

interface AuthState {
  user: User | null;
  accessToken: string | null;
  /** Android app only: the refresh token, which browsers keep in a cookie instead. */
  refreshToken: string | null;
  isLoading: boolean;
  setUser: (user: User | null) => void;
  setAccessToken: (token: string | null) => void;
  setRefreshToken: (token: string | null) => void;
  login: (credentials: LoginRequest) => Promise<void>;
  register: (data: RegisterRequest) => Promise<void>;
  logout: () => Promise<void>;
  checkAuth: () => Promise<void>;
}

export const useAuthStore = create<AuthState>()(
  subscribeWithSelector(
    persist(
      (set, _get) => ({
        user: null as User | null,
        accessToken: null as string | null,
        refreshToken: null as string | null,
        isLoading: true as boolean,

        setUser: (user: User | null) => set({ user }),
        setAccessToken: (accessToken: string | null) => set({ accessToken }),
        setRefreshToken: (refreshToken: string | null) => set({ refreshToken }),

        login: async (credentials: LoginRequest) => {
          const response = await api.post<{
            success: boolean;
            data: { user: User; accessToken: string; refreshToken?: string };
          }>('/auth/login', credentials);
          const { user, accessToken, refreshToken } = response.data.data;
          set({ user, accessToken, refreshToken: refreshToken ?? null });
        },

        register: async (credentials: RegisterRequest) => {
          const response = await api.post<{
            success: boolean;
            data: { user: User; accessToken: string; refreshToken?: string };
          }>('/auth/register', credentials);
          const { user, accessToken, refreshToken } = response.data.data;
          set({ user, accessToken, refreshToken: refreshToken ?? null });
        },

        logout: async () => {
          try {
            await api.post('/auth/logout');
          } finally {
            set({ user: null, accessToken: null, refreshToken: null });
          }
        },

        checkAuth: async () => {
          try {
            const response = await api.get<{ success: boolean; data: { user: User } }>('/auth/me');
            set({ user: response.data.data.user, isLoading: false });
          } catch (err) {
            // Offline or server hiccup: keep the saved sign-in instead of
            // signing the student out.
            const status = (err as { response?: { status?: number } }).response?.status;
            if (status === 401 || status === 403) {
              set({ user: null, accessToken: null, refreshToken: null, isLoading: false });
            } else {
              set({ isLoading: false });
            }
          }
        },
      }),
      {
        name: 'auth-storage',
        partialize: (state) => ({
          user: state.user,
          accessToken: state.accessToken,
          refreshToken: state.refreshToken,
        }),
      },
    ),
  ),
);

export const useUser = () => useAuthStore((s) => s.user);
export const useIsAuthenticated = () => useAuthStore((s) => !!s.user || !!s.accessToken);
