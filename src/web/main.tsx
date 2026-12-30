import '@fontsource-variable/inter';
import './index.css';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import App from './App';
import { ApiError } from './lib/api';
import { I18nProvider } from './lib/i18n';
import { setupPersistence } from './lib/persist';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      // keep every page's data (also on the phone, see persist.ts), not only the last 5 minutes' pages
      // (7 days: browsers fire timers above ~24.8 days at once, which would drop the data immediately)
      gcTime: 7 * 86_400_000,
      refetchOnWindowFocus: true,
      // Polling pauses automatically when the tab is hidden (refetchIntervalInBackground=false).
      refetchIntervalInBackground: false,
      retry: (count, err) => !(err instanceof ApiError && err.status > 0 && err.status < 500) && count < 2,
    },
    // a button never waits forever: the request is tried even if the phone thinks it is offline, and
    // fails with a clear message after the timeout in api.ts (the button is then usable again)
    mutations: { networkMode: 'always', retry: false },
  },
});

// opened with no internet: show the saved data and wait, instead of failing every request
onlineManager.setOnline(navigator.onLine);

// draw the app once the data saved on the device is loaded (a few ms), so pages open with it at once
setupPersistence(queryClient).finally(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <BrowserRouter>
          <App />
          <Toaster position="top-center" richColors closeButton />
        </BrowserRouter>
      </I18nProvider>
    </QueryClientProvider>
  </StrictMode>,
));

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    // save for offline use every app file loaded so far (the pages are preloaded a few seconds after login)
    const sendLoaded = () =>
      navigator.serviceWorker.ready.then((reg) => {
        const urls = performance
          .getEntriesByType('resource')
          .map((e) => new URL(e.name).pathname)
          .filter((u) => u.startsWith('/assets/'));
        reg.active?.postMessage({ type: 'cache-assets', urls: [...new Set(urls)] });
      });
    setTimeout(sendLoaded, 3_000);
    setTimeout(sendLoaded, 20_000);
  });
}
