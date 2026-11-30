/**
 * native-app.ts — what changes when the site runs inside the Android app
 * (Capacitor). In a browser this does nothing.
 *
 * - html.is-native-app: app-only styles in index.css (no grey tap flash, no
 *   pull-to-refresh bounce).
 * - Android's back button goes back a page, like the browser's; on the first
 *   page it closes the app. Without a listener it would always close the app.
 */
import { Capacitor } from '@capacitor/core';

export function initNativeApp(): void {
  if (!Capacitor.isNativePlatform()) return;
  document.documentElement.classList.add('is-native-app');
  void import('@capacitor/app').then(({ App }) =>
    App.addListener('backButton', ({ canGoBack }) => {
      if (canGoBack) window.history.back();
      else void App.exitApp();
    }),
  );
}
