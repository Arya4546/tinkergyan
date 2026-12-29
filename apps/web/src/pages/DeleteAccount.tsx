/**
 * Delete account — public page (/delete-account). Google Play requires a web
 * link where people can delete their account even without the app; the same
 * page is opened from Settings inside the app.
 *
 * Anyone can open it, but it deletes nothing by itself: the person must be
 * signed in, re-enter their password and tick the confirmation. The server
 * (DELETE /auth/account) checks the password again and only ever deletes the
 * signed-in user's own account.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { PublicPage, PRIVACY_CONTACT_EMAIL } from '../components/legal/PublicPage';
import { useAuthStore, useIsAuthenticated } from '../stores/auth.store';
import { api } from '../services/api';

const WHAT_GOES = [
  'Your account (name, email and password)',
  'All your projects, including AI models you trained',
  'Course progress, XP, level, streak and badges',
  'Your settings',
];

export default function DeleteAccount() {
  const isAuthenticated = useIsAuthenticated();
  const user = useAuthStore((s) => s.user);
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleDelete = (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || !confirmed || isDeleting) return;
    setIsDeleting(true);
    setError(null);
    void (async () => {
      try {
        await api.delete('/auth/account', { data: { password } });
        // The account no longer exists, so there is nothing to sign out of on
        // the server: just forget the session on this device.
        useAuthStore.setState({ user: null, accessToken: null, refreshToken: null });
        setDone(true);
      } catch (err: unknown) {
        const e2 = err as {
          response?: { status?: number; data?: { error?: { message?: string } } };
        };
        const message = e2.response?.data?.error?.message;
        setError(
          message ??
            (e2.response
              ? 'Your account could not be deleted. Please try again.'
              : 'No connection to the server. Check your internet and try again.'),
        );
      } finally {
        setIsDeleting(false);
        setPassword('');
      }
    })();
  };

  if (done) {
    return (
      <PublicPage title="Account deleted">
        <div className="flex items-start gap-3 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">
          <CheckCircle2 className="text-emerald-500 shrink-0 mt-0.5" size={22} />
          <p>
            Your Tinkergyan account and everything in it have been permanently deleted, and you have
            been signed out. Thank you for learning with us.
          </p>
        </div>
        <Link
          to="/"
          className="mt-8 inline-flex h-11 px-6 items-center rounded-xl bg-playful-primary text-white text-sm font-black"
        >
          Go to the home page
        </Link>
      </PublicPage>
    );
  }

  return (
    <PublicPage title="Delete your account">
      <p className="text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">
        You can permanently delete your Tinkergyan account here. This removes:
      </p>
      <ul className="list-disc pl-5 mt-3 space-y-1.5 text-[15px] text-slate-600 dark:text-slate-300">
        {WHAT_GOES.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <p className="mt-3 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">
        Projects that other students copied from your public projects are their own copies and stay
        with them. Copies in our backups are removed as those backups expire.
      </p>

      <h2
        id="delete-some-data"
        className="mt-8 font-heading font-bold text-lg text-slate-900 dark:text-white"
      >
        Delete only some of your data
      </h2>
      <ul className="list-disc pl-5 mt-3 space-y-1.5 text-[15px] text-slate-600 dark:text-slate-300">
        <li>
          <strong>A project</strong> (with its code, blocks and any AI model or camera pictures in
          it): open <em>Projects</em> in the app, choose the project, then <em>Delete</em>. It is
          removed straight away.
        </li>
        <li>
          <strong>A project from the gallery</strong>: open the project in the editor and choose{' '}
          <em>Make Private</em>. It stays in your account but no one else can see it.
        </li>
        <li>
          <strong>Your name</strong>: change it on your <em>Profile</em> page.
        </li>
      </ul>

      <div className="mt-6 flex items-start gap-3 rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <AlertTriangle size={18} className="shrink-0 mt-0.5" />
        <p>
          <strong>This cannot be undone.</strong> Download anything you want to keep from your
          projects first.
        </p>
      </div>

      {!isAuthenticated ? (
        <div className="mt-8 space-y-3">
          <p className="text-[15px] text-slate-600 dark:text-slate-300">
            Sign in to the account you want to delete to continue.
          </p>
          <Link
            to={`/login?returnTo=${encodeURIComponent('/delete-account')}`}
            className="inline-flex h-11 px-6 items-center rounded-xl bg-playful-primary text-white text-sm font-black"
          >
            Sign in to continue
          </Link>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Can&apos;t sign in? Email{' '}
            <a
              href={`mailto:${PRIVACY_CONTACT_EMAIL}?subject=${encodeURIComponent('Delete my Tinkergyan account')}`}
              className="text-playful-primary font-bold hover:underline"
            >
              {PRIVACY_CONTACT_EMAIL}
            </a>{' '}
            from the email address of the account and we will delete it for you.
          </p>
        </div>
      ) : user?.role === 'SUPER_ADMIN' ? (
        <p className="mt-8 text-[15px] text-slate-600 dark:text-slate-300">
          You are signed in as the platform administrator. That account cannot be deleted from this
          page.
        </p>
      ) : (
        <form onSubmit={handleDelete} className="mt-8 space-y-4">
          {user?.email && (
            <p className="text-[15px] text-slate-600 dark:text-slate-300">
              Signed in as <strong>{user.email}</strong>
            </p>
          )}
          <label className="block">
            <span className="text-sm font-bold">Enter your password to confirm</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 w-full h-11 px-4 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#141824] text-sm outline-none focus:border-rose-400"
              required
            />
          </label>
          <label className="flex items-start gap-2.5 text-sm text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-rose-500"
            />
            I understand that my account and all my projects will be permanently deleted.
          </label>
          {error && (
            <p role="alert" className="text-sm font-bold text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={!password || !confirmed || isDeleting}
            className="h-11 px-6 bg-rose-600 hover:bg-rose-700 text-white text-sm font-black rounded-xl transition-colors disabled:opacity-50 flex items-center gap-2"
          >
            {isDeleting ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
            Delete my account permanently
          </button>
        </form>
      )}
    </PublicPage>
  );
}
