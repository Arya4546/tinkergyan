/**
 * AdminReports — public projects that students have reported.
 *
 * "Hide from gallery" makes the project private (the owner keeps it) and
 * closes its reports; "Dismiss" closes the reports and leaves it public.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { adminApi, timeAgo } from '../../lib/admin-api';
import { Card, KindPill, PageTitle, StateMessage, VisibilityPill } from '../../components/admin/ui';

export default function AdminReports() {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['admin', 'reports'],
    queryFn: () => adminApi.reports(),
  });

  const resolve = useMutation({
    mutationFn: (v: { projectId: string; action: 'hide' | 'dismiss' }) =>
      adminApi.resolveReports(v.projectId, v.action),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: () => setError('Could not update the reports. Please try again.'),
  });

  return (
    <>
      <PageTitle
        title="Reports"
        subtitle={
          data
            ? `${data.total} reported project${data.total === 1 ? '' : 's'}`
            : 'Projects students have reported'
        }
      />

      {error && <p className="mb-3 text-sm font-semibold text-red-500">{error}</p>}

      {isLoading ? (
        <Card>
          <StateMessage>Loading reports…</StateMessage>
        </Card>
      ) : isError || !data ? (
        <Card>
          <StateMessage>Couldn't load reports.</StateMessage>
        </Card>
      ) : data.items.length === 0 ? (
        <Card>
          <StateMessage>No open reports. 🎉</StateMessage>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {data.items.map(({ project, reports }) => {
            const busy = resolve.isPending && resolve.variables?.projectId === project.id;
            return (
              <Card key={project.id}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 border-b border-slate-100 dark:border-white/10">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/admin/projects/${project.id}`}
                        className="font-heading font-bold text-slate-900 dark:text-white hover:text-purple-600 dark:hover:text-playful-highlight truncate"
                      >
                        {project.title}
                      </Link>
                      <KindPill kind={project.kind} />
                      <VisibilityPill isPublic={project.isPublic} />
                      <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300">
                        {reports.length} report{reports.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      by{' '}
                      <Link to={`/admin/users/${project.user.id}`} className="hover:underline">
                        {project.user.name} ({project.user.email})
                      </Link>
                    </p>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => resolve.mutate({ projectId: project.id, action: 'dismiss' })}
                      className="px-3.5 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5 disabled:opacity-50 cursor-pointer"
                    >
                      Dismiss
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => resolve.mutate({ projectId: project.id, action: 'hide' })}
                      className="px-3.5 py-2 rounded-xl text-sm font-bold text-white bg-red-500 hover:bg-red-600 disabled:opacity-50 cursor-pointer"
                    >
                      Hide from gallery
                    </button>
                  </div>
                </div>
                <ul className="divide-y divide-slate-100 dark:divide-white/10">
                  {reports.map((r) => (
                    <li key={r.id} className="px-5 py-3 text-sm">
                      <p className="text-slate-800 dark:text-slate-100">{r.reason}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        <Link to={`/admin/users/${r.reporter.id}`} className="hover:underline">
                          {r.reporter.name}
                        </Link>{' '}
                        · {timeAgo(r.createdAt)}
                      </p>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
