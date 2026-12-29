import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { Skeleton } from '@/components/ui/misc';
import { useBootQuery } from '@/hooks/useBoot';
import { configureFormat } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import Login from '@/pages/Login';
import { api, ApiError } from '@/lib/api';
import { clearPersisted } from '@/lib/persist';
import type { PortalMe } from '@/pages/Portal';

const Board = lazy(() => import('@/pages/Board'));
const ListView = lazy(() => import('@/pages/ListView'));
const Today = lazy(() => import('@/pages/Today'));
const Chats = lazy(() => import('@/pages/Chats'));
const Dashboard = lazy(() => import('@/pages/Dashboard'));
const Finance = lazy(() => import('@/pages/Finance'));
const Orders = lazy(() => import('@/pages/Orders'));
const Campaigns = lazy(() => import('@/pages/Campaigns'));
const Team = lazy(() => import('@/pages/Team'));
const AgentStats = lazy(() => import('@/pages/AgentStats'));
const ActivityPage = lazy(() => import('@/pages/Activity'));
const SettingsPage = lazy(() => import('@/pages/Settings'));
const Resellers = lazy(() => import('@/pages/Resellers'));
const ResellerDetail = lazy(() => import('@/pages/ResellerDetail'));
const Portal = lazy(() => import('@/pages/Portal'));

function PageFallback() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}

function Protected({ admin, children }: { admin?: boolean; children: React.ReactNode }) {
  const { data } = useBootQuery();
  if (admin && data?.user.role !== 'admin') return <Navigate to="/today" replace />;
  return <Suspense fallback={<PageFallback />}>{children}</Suspense>;
}

export default function App() {
  const { data, isLoading, isError, error, refetch, isFetching } = useBootQuery();
  // only a 401 means "logged out"; any other failure (slow Google Sheets, network) keeps the user in the app
  const unauth = isError && error instanceof ApiError && error.status === 401;
  // not a team member: maybe a reseller logged in to their portal
  const portal = useQuery({ queryKey: ['portal'], queryFn: () => api<PortalMe>('/portal/me'), enabled: unauth, retry: false, staleTime: 5 * 60_000 });
  const { locale } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();

  useEffect(() => {
    if (data) configureFormat({ tz: data.settings.timezone, currency: data.settings.currency, locale });
  }, [data, locale]);

  useEffect(() => {
    if (unauth) clearPersisted();
  }, [unauth]);

  // once signed in, download the other pages' code in the background so the first click on a page is instant
  const role = data && !unauth ? data.user.role : null;
  useEffect(() => {
    if (!role) return;
    const id = setTimeout(() => {
      const pages = [
        () => import('@/pages/Board'), () => import('@/pages/ListView'), () => import('@/pages/Today'), () => import('@/pages/Chats'),
        () => import('@/pages/Orders'),
      ];
      if (role === 'admin') {
        pages.push(
          () => import('@/pages/Dashboard'), () => import('@/pages/Finance'), () => import('@/pages/Campaigns'), () => import('@/pages/Team'),
          () => import('@/pages/AgentStats'), () => import('@/pages/Activity'), () => import('@/pages/Settings'), () => import('@/pages/Resellers'),
          () => import('@/pages/ResellerDetail'),
        );
        // settings are not kept on the device between visits (API key): fetch them early
        qc.prefetchQuery({ queryKey: ['settings'], queryFn: () => api('/settings'), staleTime: 60_000 });
      }
      pages.reduce((p, load) => p.then(() => load().then(() => undefined, () => undefined)), Promise.resolve());
    }, 1500);
    return () => clearTimeout(id);
  }, [role, qc]);

  useEffect(() => {
    const onUnauth = () => {
      clearPersisted();
      qc.setQueryData(['me'], null);
      navigate('/login');
    };
    window.addEventListener('lf:unauthorized', onUnauth);
    return () => window.removeEventListener('lf:unauthorized', onUnauth);
  }, [navigate, qc]);

  if (isLoading || (unauth && portal.isLoading)) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <img src="/icons/icon.svg" alt="" className="size-12 animate-pulse rounded-2xl" />
      </div>
    );
  }

  if (!data && isError && !unauth) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
        <img src="/icons/icon.svg" alt="" className="size-12 rounded-2xl" />
        <p className="text-sm text-muted-foreground">Connexion lente au serveur. Vos données arrivent…</p>
        <button type="button" className="rounded-lg border px-4 py-2 text-sm font-medium" disabled={isFetching} onClick={() => refetch()}>
          {isFetching ? 'Chargement…' : 'Réessayer'}
        </button>
      </div>
    );
  }

  if (unauth && portal.data) {
    return (
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="*" element={<Portal me={portal.data} />} />
        </Routes>
      </Suspense>
    );
  }

  const authed = !!data && !unauth;
  if (!authed) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  const home = data.user.role === 'admin' ? '/board' : '/today';
  return (
    <Routes>
      <Route path="/login" element={<Navigate to={home} replace />} />
      <Route element={<AppShell />}>
        <Route index element={<Navigate to={home} replace />} />
        <Route path="/board" element={<Protected><Board /></Protected>} />
        <Route path="/list" element={<Protected><ListView /></Protected>} />
        <Route path="/today" element={<Protected><Today /></Protected>} />
        <Route path="/chats" element={<Protected><Chats /></Protected>} />
        <Route path="/dashboard" element={<Protected admin><Dashboard /></Protected>} />
        <Route path="/orders" element={<Protected><Orders /></Protected>} />
        <Route path="/finance" element={<Protected admin><Finance /></Protected>} />
        <Route path="/campaigns" element={<Protected admin><Campaigns /></Protected>} />
        <Route path="/team" element={<Protected admin><Team /></Protected>} />
        <Route path="/team/:id" element={<Protected admin><AgentStats /></Protected>} />
        <Route path="/activity" element={<Protected admin><ActivityPage /></Protected>} />
        <Route path="/resellers" element={<Protected admin><Resellers /></Protected>} />
        <Route path="/resellers/:id" element={<Protected admin><ResellerDetail /></Protected>} />
        <Route path="/settings" element={<Protected admin><SettingsPage /></Protected>} />
        <Route path="*" element={<Navigate to={home} replace />} />
      </Route>
    </Routes>
  );
}
