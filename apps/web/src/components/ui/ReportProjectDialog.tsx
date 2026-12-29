/**
 * ReportProjectDialog.tsx
 *
 * Lets a student flag someone else's public project ("this is mean / not
 * appropriate / has personal info"). Reports go to the admin panel, where
 * staff can take the project out of the gallery. Required by Google Play for
 * apps where users share content, and expected for an app used by children.
 */
import { useEffect, useState } from 'react';
import { Flag, X } from 'lucide-react';
import { api } from '../../services/api';

const REASONS = [
  'Rude, mean or bullying',
  'Not appropriate for students',
  'Shows personal information or someone’s photo',
  'Copied from someone else',
  'Something else',
] as const;

interface Props {
  project: { id: string; title: string } | null;
  onClose: () => void;
  onReported: () => void;
}

export function ReportProjectDialog({ project, onClose, onReported }: Props) {
  const [reason, setReason] = useState<string>('');
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!project) return;
    setReason('');
    setDetails('');
    setError(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [project, onClose]);

  if (!project) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason) return;
    setSending(true);
    setError(null);
    try {
      const text = details.trim() ? `${reason}: ${details.trim()}` : reason;
      await api.post(`/projects/${project.id}/report`, { reason: text.slice(0, 500) });
      onReported();
    } catch (err) {
      const message = (err as { response?: { data?: { error?: { message?: string } } } }).response
        ?.data?.error?.message;
      setError(message ?? 'Could not send the report. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={(e) => void submit(e)}
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-title"
        className="bg-white dark:bg-[#15152b] border border-slate-200 dark:border-white/10 rounded-3xl max-w-md w-full shadow-2xl p-6 flex flex-col gap-4 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-2xl bg-red-50 dark:bg-red-950/40 flex items-center justify-center shrink-0">
            <Flag size={18} className="text-red-500" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 id="report-title" className="text-lg font-bold text-slate-900 dark:text-white">
              Report project
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              “{project.title}”
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <p className="text-sm text-slate-600 dark:text-slate-300">
          What is wrong with this project? Our team will check it. The creator is not told who
          reported it.
        </p>

        <div className="flex flex-col gap-2">
          {REASONS.map((r) => (
            <label
              key={r}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl border text-sm font-semibold cursor-pointer transition-colors ${
                reason === r
                  ? 'border-red-400 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                  : 'border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5'
              }`}
            >
              <input
                type="radio"
                name="report-reason"
                value={r}
                checked={reason === r}
                onChange={() => setReason(r)}
                className="accent-red-500"
              />
              {r}
            </label>
          ))}
        </div>

        <textarea
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          maxLength={400}
          rows={3}
          placeholder="Tell us more (optional)"
          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0f1020] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-400 resize-none"
        />

        {error && <p className="text-sm font-semibold text-red-500">{error}</p>}

        <div className="flex justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!reason || sending}
            className="px-4 py-2.5 rounded-xl text-sm font-bold text-white bg-red-500 hover:bg-red-600 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {sending ? 'Sending…' : 'Send report'}
          </button>
        </div>
      </form>
    </div>
  );
}
