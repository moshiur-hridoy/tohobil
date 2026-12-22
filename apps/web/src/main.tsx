import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import '@fontsource/noto-sans-bengali/400.css';
import '@fontsource/noto-sans-bengali/500.css';
import '@fontsource/noto-sans-bengali/600.css';
import '@fontsource/noto-sans-bengali/700.css';
import { i18n } from './lib/i18n';
import { App } from './App';
import { usePrivacy } from './lib/privacy';
import { usePrivacyBlur } from './lib/privacyBlur';
import { pruneSaved } from './lib/offline';
import { loadAndroidSessionStorage } from './lib/sessionStorage';
import { AuthProvider } from './lib/auth';
import { DemoBanner, IS_DEMO } from './demo/DemoUi';
import { hideSplash } from './lib/splash';
import { watchStatusBar } from './lib/theme';
import './styles/theme.css';
import './styles/globals.css';

void pruneSaved();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      // Run even when the browser reports no network: the kept copy is read then (lib/offline.ts).
      networkMode: 'always',
    },
    // Never hold a payment or vote back to send it later: without a connection it fails at once.
    mutations: { networkMode: 'always' },
  },
});

/** The amounts are plain text, so a privacy switch re-draws the screen (the route and data stay). */
function PrivateApp() {
  usePrivacyBlur();
  return <App key={String(usePrivacy())} />;
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

async function start(container: HTMLElement) {
  await loadAndroidSessionStorage().catch((error: unknown) => console.error('Android session storage read failed', error));
  ReactDOM.createRoot(container).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <BrowserRouter>
            <AuthProvider>
              <PrivateApp />
              {IS_DEMO && <DemoBanner />}
            </AuthProvider>
          </BrowserRouter>
        </I18nextProvider>
      </QueryClientProvider>
    </React.StrictMode>,
  );

  watchStatusBar();
  hideSplash();
}
void start(root);
