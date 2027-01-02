import '@fontsource-variable/inter-tight/index.css';
import '@fontsource-variable/manrope/index.css';
import '@fontsource/instrument-serif/400-italic.css';
import './styles.css';
import { startTheme } from './theme';
import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ScrollToTop } from './components/ScrollToTop';
import { call, queryClient } from './api';
import { Skeleton } from './components/ui';
import { HomePage } from './pages/HomePage';

// Attendees on slow phones download only the home page up front; heavier public and staff flows load on demand.
const StaffApp = lazy(() => import('./StaffApp'));
const RegisterPage = lazy(() => import('./pages/RegisterPage').then((m) => ({ default: m.RegisterPage })));
const InfoPage = lazy(() => import('./pages/InfoPage').then((m) => ({ default: m.InfoPage })));
const DigitalIdPage = lazy(() => import('./pages/DigitalIdPage').then((m) => ({ default: m.DigitalIdPage })));
const LegalPage = lazy(() => import('./pages/LegalPage').then((m) => ({ default: m.LegalPage })));

// Lets a check-in station reopen with no signal. Browsers allow it on https and on localhost only.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost'))
  void navigator.serviceWorker.register('/sw.js');

startTheme();

// Errors a screen could not handle show under Settings, Recent errors. A few per visit is enough.
let reported = 0;
const report = (message: string) => {
  if (reported++ >= 5) return;
  void call('reportClientError', {
    body: { message: message.slice(0, 300), page: location.pathname.slice(0, 200) },
  }).catch(() => undefined);
};
addEventListener('error', (e) => report(e.message || 'Script error'));
addEventListener('unhandledrejection', (e) => report(String((e.reason as Error)?.message ?? e.reason)));

function AppRoutes() {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary resetKey={pathname}>
      <Suspense
        fallback={
          <main className="narrow">
            <Skeleton />
          </main>
        }
      >
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/register/:code" element={<RegisterPage />} />
          <Route path="/info/:code" element={<InfoPage />} />
          <Route path="/id" element={<DigitalIdPage />} />
          {(['privacy', 'terms', 'cookies', 'your-data'] as const).map((page) => (
            <Route key={page} path={`/${page}`} element={<LegalPage key={page} page={page} />} />
          ))}
          <Route path="*" element={<StaffApp />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ScrollToTop />
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
