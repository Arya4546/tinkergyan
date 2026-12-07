import { AnimatePresence, motion } from 'framer-motion';
import { useUIStore } from '../../stores/ui.store';
import { CheckCircle2, AlertCircle, Info, XCircle, X } from 'lucide-react';

export const EditorToast = () => {
  const toasts = useUIStore((s) => s.toasts);
  const removeToast = useUIStore((s) => s.removeToast);

  return (
    // Phones: toasts span the screen (a 280px toast at right-4 hung off a 320px
    // screen). From sm up: a stack in the top-right corner.
    <div className="fixed top-20 inset-x-0 sm:left-auto sm:right-4 z-[100] flex flex-col sm:items-end gap-3 pointer-events-none p-3 sm:p-4">
      <AnimatePresence>
        {toasts.map((t) => {
          let Icon = Info;
          let color = 'text-primary-500';
          let border = 'border-slate-100 dark:border-dark-border';

          if (t.type === 'success') {
            Icon = CheckCircle2;
            color = 'text-emerald-500';
            border = 'border-emerald-200 dark:border-emerald-900/50';
          } else if (t.type === 'error') {
            Icon = XCircle;
            color = 'text-red-500';
            border = 'border-red-200 dark:border-red-900/50';
          } else if (t.type === 'warning') {
            Icon = AlertCircle;
            color = 'text-warning-500';
            border = 'border-warning-200 dark:border-warning-900/50';
          }

          return (
            <motion.div
              layout
              key={t.id}
              initial={{ opacity: 0, x: 50, scale: 0.95 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.2 } }}
              className={`flex items-start gap-3 p-4 w-full sm:w-auto sm:min-w-[280px] max-w-sm mx-auto sm:mx-0 rounded-2xl shadow-xl border bg-white dark:bg-dark-surface ${border} pointer-events-auto`}
            >
              <Icon className={`w-5 h-5 shrink-0 ${color}`} />
              <div className="flex-1 min-w-0 flex flex-col gap-1 mt-0.5 break-words">
                <span className="font-sans font-bold text-sm text-slate-800 dark:text-white">
                  {t.title}
                </span>
                {t.message && (
                  <span className="font-sans text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {t.message}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => removeToast(t.id)}
                aria-label="Dismiss notification"
                className="p-1 -m-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
