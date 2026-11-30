import type { CapacitorConfig } from '@capacitor/cli';

// Android app: the built site (dist/) is packaged inside the APK and talks to the
// live API (VITE_API_URL in .env.android). Same setup as the STEMmantra LMS app.
// Build with `pnpm build:android`, then open android/ in Android Studio.
const config: CapacitorConfig = {
  appId: 'com.stemmantra.code',
  appName: 'Tinkergyan',
  webDir: 'dist',
  plugins: {
    // Capacitor's built-in system bars: the page is kept below the status bar and
    // above the keyboard (no viewport-fit=cover), with light icons for the app's
    // dark header. The bar's colour is the window background in styles.xml.
    SystemBars: { style: 'DARK', insetsHandling: 'css' },
  },
};

export default config;
