/**
 * native-app.ts — what changes when the site runs inside the Android app
 * (Capacitor). In a browser this does nothing.
 *
 * - html.is-native-app: app-only styles in index.css (no grey tap flash, no
 *   pull-to-refresh bounce).
 * - Android's back button goes back a page, like the browser's. On a home page
 *   (dashboard, admin, landing, login) or the first page it closes the app,
 *   so Back never walks into the login screen and looks like a sign-out.
 *   Without a listener it would always close the app.
 */
import { Capacitor } from '@capacitor/core';

const HOME_PATHS = new Set(['/', '/login', '/register', '/dashboard', '/admin']);

export function initNativeApp(): void {
  if (!Capacitor.isNativePlatform()) return;
  document.documentElement.classList.add('is-native-app');
  void import('@capacitor/app').then(({ App }) =>
    App.addListener('backButton', ({ canGoBack }) => {
      const path = window.location.pathname.replace(/\/+$/, '') || '/';
      if (canGoBack && !HOME_PATHS.has(path)) window.history.back();
      else void App.exitApp();
    }),
  );
}
