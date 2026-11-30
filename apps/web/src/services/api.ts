import type { AxiosError, InternalAxiosRequestConfig } from 'axios';
import type { User } from '@tinkergyan/shared-types';
import axios from 'axios';
import { Capacitor } from '@capacitor/core';
import { useAuthStore } from '../stores/auth.store';

/**
 * Inside the Android app the refresh-token cookie can't be relied on (to the
 * WebView it's a third-party cookie), so the app asks the API for the refresh
 * token in the response body, keeps it in the auth store (saved on the phone)
 * and sends it back to /auth/refresh. See auth.controller.ts on the server.
 */
const IS_APP = Capacitor.isNativePlatform();
const APP_HEADERS: Record<string, string> = IS_APP ? { 'X-Tinkergyan-App': '1' } : {};

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  withCredentials: true,
  headers: APP_HEADERS,
});

api.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = useAuthStore.getState().accessToken;
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error: unknown) => Promise.reject(error instanceof Error ? error : new Error(String(error))),
);

let isRefreshing = false;
let failedQueue: Array<{ resolve: (value?: unknown) => void; reject: (reason?: any) => void }> = [];

const processQueue = (error: AxiosError | null, token: string | null = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };

    if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
      if (
        originalRequest.url?.includes('/auth/login') ||
        originalRequest.url?.includes('/auth/refresh') ||
        originalRequest.url?.includes('/auth/logout')
      ) {
        return Promise.reject(error);
      }

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            if (originalRequest.headers) {
              originalRequest.headers.Authorization = `Bearer ${String(token)}`;
            }
            return api(originalRequest);
          })
          .catch((err: unknown) =>
            Promise.reject(err instanceof Error ? err : new Error(String(err))),
          );
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const stored = useAuthStore.getState().refreshToken;
        const { data } = await axios.post<{
          data: { user: User; accessToken: string; refreshToken?: string };
        }>(
          `${import.meta.env.VITE_API_URL || '/api'}/auth/refresh`,
          IS_APP && stored ? { refreshToken: stored } : {},
          { withCredentials: true, headers: APP_HEADERS },
        );

        const newAccessToken = data.data.accessToken;
        useAuthStore.getState().setAccessToken(newAccessToken);
        useAuthStore.getState().setUser(data.data.user);
        // The server rotates the refresh token on every use; keep the new one.
        if (data.data.refreshToken) {
          useAuthStore.getState().setRefreshToken(data.data.refreshToken);
        }

        if (originalRequest.headers) {
          originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
        }

        processQueue(null, newAccessToken);
        return api(originalRequest);
      } catch (err) {
        processQueue(err as AxiosError, null);
        // Sign out only when the server says the session is over. A network
        // blip (no signal, a phone call, the app waking up) keeps the session,
        // and the next request tries again.
        const status = (err as AxiosError).response?.status;
        if (status === 401 || status === 403) {
          // Clear auth state gracefully so React Router redirects, avoiding hard refresh loops
          useAuthStore
            .getState()
            .logout()
            .catch(() => {});
        }
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  },
);
