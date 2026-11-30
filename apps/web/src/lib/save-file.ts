/**
 * save-file.ts — "Download" that works in the browser and in the Android app.
 *
 * Browsers save a Blob through a temporary <a download> link. The Android app's
 * WebView ignores those links, so there the file is written to the app's cache
 * and Android's share sheet opens: the student can save it to Files or Drive,
 * or send it on WhatsApp. The plugins are only loaded inside the app.
 */
import { Capacitor } from '@capacitor/core';

/** True inside the Android (or iOS) app, false in a browser. */
export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === 'string' ? reader.result.replace(/^data:[^,]*,/, '') : '');
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Saves `blob` as `fileName`. Resolves once the browser download has started
 * or the share sheet has closed (closing it without choosing is not an error).
 */
export async function saveFile(blob: Blob, fileName: string): Promise<void> {
  if (isNativeApp()) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/share'),
    ]);
    const { uri } = await Filesystem.writeFile({
      path: fileName,
      data: await blobToBase64(blob),
      directory: Directory.Cache,
      recursive: true,
    });
    try {
      await Share.share({ title: fileName, files: [uri] });
    } catch (err) {
      // Closing the share sheet without picking anything.
      if (!/cancel/i.test(err instanceof Error ? err.message : String(err))) throw err;
    }
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking at once can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
