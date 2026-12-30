/**
 * AdminFeatures — who can use each optional feature.
 *
 * Off / Selected users / Everyone. The picked list survives every mode change,
 * so a feature can be switched off for a day and back without re-ticking.
 */
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useState } from 'react';
import { CircleOff, Globe, UserCheck } from 'lucide-react';
import {
  adminApi,
  timeAgo,
  type AdminFeature,
  type FeatureMode,
  type FeatureUserRow,
} from '../../lib/admin-api';
import {
  Avatar,
  Card,
  PageTitle,
  Pager,
  SearchBox,
  Select,
  StateMessage,
} from '../../components/admin/ui';

const PAGE_SIZE = 20;

const MODES: { id: FeatureMode; label: string; hint: string; icon: typeof Globe }[] = [
  { id: 'OFF', label: 'Off', hint: 'Only you can use it.', icon: CircleOff },
  { id: 'SELECTED', label: 'Selected users', hint: 'Only people you tick.', icon: UserCheck },
  { id: 'ALL', label: 'Everyone', hint: 'All users, and new ones too.', icon: Globe },
];

const failure = (err: unknown) =>
  (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
    ?.message ?? 'Could not save the change. Please try again.';

export default function AdminFeatures() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin', 'features'],
    queryFn: adminApi.features,
  });

  return (
    <>
      <PageTitle title="Features" subtitle="Choose who can use each optional feature" />
      {isLoading ? (
        <Card>
          <StateMessage>Loading features…</StateMessage>
        </Card>
      ) : isError || !data ? (
        <Card>
          <StateMessage>Couldn&apos;t load features.</StateMessage>
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          {data.features.map((f) => (
            <FeatureCard key={f.key} feature={f} />
          ))}
        </div>
      )}
    </>
  );
}

function FeatureCard({ feature }: { feature: AdminFeature }) {
  const queryClient = useQueryClient();
  const setMode = useMutation({
    mutationFn: (mode: FeatureMode) => adminApi.setFeatureMode(feature.key, mode),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['admin', 'features'] }),
  });
  const mode = setMode.isPending ? setMode.variables : feature.mode;

  return (
    <Card>
      <div className="p-5">
        <h2 className="font-heading font-bold text-lg text-slate-900 dark:text-white">
          {feature.name}
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{feature.description}</p>

        <div
          role="radiogroup"
          aria-label={`Who can use ${feature.name}`}
          className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-4"
        >
          {MODES.map(({ id, label, hint, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={mode === id}
              disabled={setMode.isPending}
              onClick={() => mode !== id && setMode.mutate(id)}
              className={`flex items-center gap-3 p-3.5 rounded-xl border text-left transition-colors cursor-pointer disabled:cursor-wait ${
                mode === id
                  ? 'border-purple-500 ring-2 ring-purple-500/20 bg-purple-50/60 dark:bg-purple-950/30'
                  : 'border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5'
              }`}
            >
              <Icon
                size={18}
                className={`shrink-0 ${mode === id ? 'text-purple-600 dark:text-playful-highlight' : 'text-slate-400'}`}
              />
              <span>
                <span className="block text-sm font-bold">{label}</span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  {id === 'SELECTED' && feature.selectedCount > 0
                    ? `${feature.selectedCount} of ${feature.totalUsers} ticked.`
                    : hint}
                </span>
              </span>
            </button>
          ))}
        </div>
        {setMode.isError && (
          <p role="alert" className="mt-3 text-sm font-semibold text-red-500">
            {failure(setMode.error)}
          </p>
        )}
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-3">
          Turning it off never deletes anything. Students&apos; projects are hidden and come back
          when you turn it on again.
        </p>
      </div>

      {mode === 'SELECTED' && <UserPicker feature={feature} />}

      {feature.history.length > 0 && (
        <details className="border-t border-slate-100 dark:border-white/10 px-5 py-3.5 text-sm">
          <summary className="cursor-pointer font-semibold text-slate-600 dark:text-slate-300">
            Recent changes
          </summary>
          <ul className="mt-2 flex flex-col gap-1 text-slate-500 dark:text-slate-400">
            {feature.history.map((h) => (
              <li key={h.id}>
                <b className="font-semibold text-slate-700 dark:text-slate-200">{h.actorName}</b>{' '}
                {h.action.charAt(0).toLowerCase() + h.action.slice(1)} · {timeAgo(h.createdAt)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

function UserPicker({ feature }: { feature: AdminFeature }) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [only, setOnly] = useState('');
  const [page, setPage] = useState(1);

  const { data, isError } = useQuery({
    queryKey: ['admin', 'feature-users', feature.key, { search, only, page }],
    queryFn: () => adminApi.featureUsers(feature.key, { search, only, page, pageSize: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });

  // Unticking the last person on the last page leaves that page empty.
  const lastPage = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  if (data && page > lastPage) setPage(lastPage);

  const change = useMutation({
    mutationFn: (body: Parameters<typeof adminApi.setFeatureUsers>[1]) =>
      adminApi.setFeatureUsers(feature.key, body),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'feature-users', feature.key] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'features'] }),
      ]),
  });

  const isTicked = (u: FeatureUserRow) =>
    change.isPending && 'userIds' in change.variables && change.variables.userIds.includes(u.id)
      ? change.variables.selected
      : u.selected;

  const everyone = (selected: boolean) =>
    change.mutate({ selected, matching: true, ...(search && { search }) });
  const who = search ? `all ${data?.total ?? ''} found` : `all ${data?.total ?? ''} users`;
  const bulk =
    'px-3.5 h-10 rounded-xl text-sm font-bold border border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5 disabled:opacity-50 cursor-pointer';

  return (
    <div className="border-t border-slate-100 dark:border-white/10">
      <div className="p-5 pb-3 flex flex-wrap items-end gap-2">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search name or email"
        />
        <Select
          label="Show"
          value={only}
          onChange={(v) => {
            setOnly(v);
            setPage(1);
          }}
          options={[
            { value: '', label: 'All users' },
            { value: 'selected', label: 'Ticked only' },
          ]}
        />
        <button
          type="button"
          className={bulk}
          disabled={change.isPending || !data?.total || only === 'selected'}
          onClick={() => everyone(true)}
        >
          Tick {who}
        </button>
        <button
          type="button"
          className={bulk}
          disabled={change.isPending || feature.selectedCount === 0}
          onClick={() => everyone(false)}
        >
          Untick {search ? 'those found' : 'everyone'}
        </button>
      </div>
      <p className="px-5 pb-3 text-xs text-slate-500 dark:text-slate-400">
        Ticking everyone covers accounts that exist now. To include people who join later, choose{' '}
        <b>Everyone</b> above.
      </p>
      {change.isError && (
        <p role="alert" className="px-5 pb-3 text-sm font-semibold text-red-500">
          {failure(change.error)}
        </p>
      )}

      {isError ? (
        <StateMessage>Couldn&apos;t load users.</StateMessage>
      ) : !data ? (
        <StateMessage>Loading users…</StateMessage>
      ) : data.users.length === 0 ? (
        <StateMessage>{only ? 'Nobody is ticked yet.' : 'No users found.'}</StateMessage>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-white/5 border-t border-slate-100 dark:border-white/5">
          {data.users.map((u) => (
            <li key={u.id}>
              <label className="flex items-center gap-3 px-5 py-2.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5">
                <input
                  type="checkbox"
                  className="w-5 h-5 accent-purple-600 shrink-0"
                  checked={isTicked(u)}
                  disabled={change.isPending}
                  onChange={(e) => change.mutate({ selected: e.target.checked, userIds: [u.id] })}
                />
                <Avatar name={u.name} size={32} />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold truncate">{u.name}</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                    {u.email}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {data && data.total > PAGE_SIZE && (
        <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />
      )}
    </div>
  );
}
