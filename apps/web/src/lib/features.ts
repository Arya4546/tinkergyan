/**
 * features.ts — optional features the super admin switches on.
 *
 * This only decides what to show. The server checks every request itself, so
 * hiding a button here is a convenience, never the lock.
 */
import { useQuery } from '@tanstack/react-query';
import { api } from '../services/api';
import { useAuthStore } from '../stores/auth.store';

export type FeatureKey = 'circuit_simulator';

/** `undefined` while the answer is still loading. */
export function useFeature(key: FeatureKey): boolean | undefined {
  const userId = useAuthStore((s) => s.user?.id);
  const { data, isError } = useQuery({
    // Per person: two students sharing a computer may have different access.
    queryKey: ['features', userId],
    queryFn: async () => {
      const res = await api.get('/user/features');
      return res.data.data.features as string[];
    },
    enabled: !!userId,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  if (data) return data.includes(key);
  return isError ? false : undefined;
}

/** True when a request failed because the feature was switched off. */
export const isFeatureOff = (err: unknown): boolean =>
  (err as { response?: { data?: { error?: { code?: string } } } })?.response?.data?.error?.code ===
  'FEATURE_DISABLED';

/** boardTarget of circuit simulator projects. */
export const CIRCUIT_TARGET = 'circuit';
