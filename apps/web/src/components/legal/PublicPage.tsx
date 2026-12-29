/**
 * Frame for the public, signed-out-friendly pages (Privacy Policy, Delete
 * account). Google Play links to both, so they must open without the app and
 * without signing in.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { CartoonRocket } from '@/components/illustrations/CartoonRocket';
import { useIsAuthenticated } from '../../stores/auth.store';

/**
 * Where people write to about their data: the address stemmantra.com
 * publishes for contact and for privacy requests (its own Privacy Policy uses
 * it too). Shown on the Privacy Policy and the Delete account page, which
 * Google Play links to.
 */
export const PRIVACY_CONTACT_EMAIL = 'sales@stemmantra.com';

export function PublicPage({ title, children }: { title: string; children: ReactNode }) {
  const isAuthenticated = useIsAuthenticated();
  return (
    <div className="min-h-screen bg-playful-light-bg dark:bg-[#050B14] font-playful text-tg-dark dark:text-white">
      <header className="max-w-3xl mx-auto px-5 pt-6 flex items-center justify-between gap-3">
        <Link
          to={isAuthenticated ? '/dashboard' : '/'}
          className="flex items-center gap-2 font-heading font-black text-lg text-playful-primary dark:text-playful-highlight"
        >
          <CartoonRocket className="w-8 h-8" />
          Tinkergyan
        </Link>
        <Link
          to={isAuthenticated ? '/dashboard' : '/'}
          className="flex items-center gap-1.5 text-sm font-bold text-slate-500 dark:text-slate-400 hover:text-tg-dark dark:hover:text-white"
        >
          <ArrowLeft size={16} /> {isAuthenticated ? 'Dashboard' : 'Home'}
        </Link>
      </header>
      <main className="max-w-3xl mx-auto px-5 py-8">
        <div className="bg-white/90 dark:bg-[#0B1121]/90 rounded-3xl border border-slate-200/80 dark:border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.06)] p-6 sm:p-10">
          <h1 className="font-heading font-black text-3xl sm:text-4xl tracking-tight mb-6">
            {title}
          </h1>
          {children}
        </div>
        <p className="text-center text-xs text-slate-400 dark:text-slate-500 mt-6">
          <Link to="/privacy" className="hover:underline">
            Privacy Policy
          </Link>
          {' · '}
          <Link to="/delete-account" className="hover:underline">
            Delete account
          </Link>
        </p>
      </main>
    </div>
  );
}
