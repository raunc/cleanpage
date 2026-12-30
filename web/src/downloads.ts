// The address of the finished PDF for the Download button.
//
// Usually a blob: address. That only works in the window that made it, and
// Firefox for Android opens downloads from a home-screen app in another
// window, which then showed an empty PDF. So in Firefox the PDF gets a real
// address under /downloads/, served by the service worker from its cache (see
// vite.config.ts). Not elsewhere: Chrome and Safari fetch downloads past the
// service worker, straight from the server, which does not have the file.
//
// Started from a Firefox home-screen shortcut, even that fails: Firefox hands
// every download to a separate window that stays on about:blank. There the
// PDF is opened in the app's own window instead (inline, no download), and
// Firefox's PDF viewer offers share and download.

const CACHE = 'downloads';

export interface Download {
  url: string;
  /** Free what the address holds. */
  release: () => void;
}

const isFirefox = /\bFirefox\//.test(navigator.userAgent);

/** Running as a Firefox home-screen app: the PDF is opened, not downloaded. */
export const openInsteadOfDownload = isFirefox && matchMedia('(display-mode: standalone)').matches;

export async function publish(file: File): Promise<Download> {
  if (isFirefox && navigator.serviceWorker?.controller && 'caches' in window) {
    try {
      const cache = await caches.open(CACHE);
      // Only the latest PDF is kept.
      for (const request of await cache.keys()) await cache.delete(request);
      const url = `/downloads/${encodeURIComponent(file.name)}`;
      const headers = {
        'Content-Type': file.type,
        'Content-Length': String(file.size),
        // Save it rather than only show it, except where it is opened in place.
        'Content-Disposition': `${openInsteadOfDownload ? 'inline' : 'attachment'}; filename="${file.name}"`,
      };
      await cache.put(url, new Response(file, { headers }));
      return { url, release: () => {} };
    } catch (err) {
      console.warn('Falling back to a blob: address', err);
    }
  }
  // Not Firefox, or no service worker yet (the first visit): a blob: address.
  const url = URL.createObjectURL(file);
  return { url, release: () => URL.revokeObjectURL(url) };
}
