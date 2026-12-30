import { useQueryClient } from '@tanstack/react-query';
import {
  Activity, BarChart3, CalendarCheck2, Columns3, Globe, LayoutList, LogOut, Megaphone, MessageCircle, Moon, Plus, Search, Settings, ShoppingCart,
  Store, Sun, Users, Wallet,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useState } from 'react';
import { NavLink, Outlet, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown';
import { Avatar } from '@/components/ui/misc';
import { useBoot } from '@/hooks/useBoot';
import { useHotkey } from '@/hooks/useHotkeys';
import { useTheme } from '@/hooks/useTheme';
import { api } from '@/lib/api';
import { clearPersisted } from '@/lib/persist';
import { useI18n, type Locale, type TKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { NotificationBell } from './NotificationBell';
import { OfflineBanner } from './OfflineBanner';
import { QuickLogProvider } from './lead/QuickLogContext';
import { StageDialogsProvider } from './lead/StageDialogs';

const LeadDrawer = lazy(() => import('./lead/LeadDrawer'));
const NewLeadDialog = lazy(() => import('./lead/NewLeadDialog'));
const SearchDialog = lazy(() => import('./SearchDialog'));

interface NavItem {
  to: string;
  label: TKey;
  icon: typeof Columns3;
  admin?: boolean;
}

const NAV: NavItem[] = [
  { to: '/today', label: 'nav.today', icon: CalendarCheck2 },
  { to: '/board', label: 'nav.board', icon: Columns3 },
  { to: '/list', label: 'nav.list', icon: LayoutList },
  { to: '/chats', label: 'nav.chats', icon: MessageCircle },
  { to: '/orders', label: 'nav.orders', icon: ShoppingCart },
  { to: '/dashboard', label: 'nav.dashboard', icon: BarChart3, admin: true },
  { to: '/finance', label: 'nav.finance', icon: Wallet, admin: true },
  { to: '/campaigns', label: 'nav.campaigns', icon: Megaphone, admin: true },
  { to: '/activity', label: 'nav.activity', icon: Activity, admin: true },
  { to: '/resellers', label: 'nav.resellers', icon: Store, admin: true },
  { to: '/team', label: 'nav.team', icon: Users, admin: true },
  { to: '/settings', label: 'nav.settings', icon: Settings, admin: true },
];

export function AppShell() {
  const boot = useBoot();
  const { t, locale, setLocale } = useI18n();
  const { dark, toggle } = useTheme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [newLead, setNewLead] = useState(false);
  const [search, setSearch] = useState(false);
  const leadCode = params.get('lead');

  useHotkey('n', useCallback(() => setNewLead(true), []));
  useHotkey('/', useCallback(() => setSearch(true), []));

  const closeLead = () => {
    const p = new URLSearchParams(params);
    p.delete('lead');
    setParams(p, { replace: true });
  };

  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    clearPersisted();
    qc.clear();
    navigate('/login');
  };

  const items = NAV.filter((n) => !n.admin || boot.isAdmin);
  const mobileTabs: NavItem[] = [
    { to: '/board', label: 'nav.board', icon: Columns3 },
    { to: '/today', label: 'nav.today', icon: CalendarCheck2 },
    { to: '/chats', label: 'nav.chats', icon: MessageCircle },
    boot.isAdmin ? { to: '/dashboard', label: 'nav.stats', icon: BarChart3 } : { to: '/list', label: 'nav.list', icon: LayoutList },
  ];

  return (
    <QuickLogProvider>
    <StageDialogsProvider>
    <div className="flex min-h-dvh">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-e bg-card/60 p-3 backdrop-blur lg:flex">
        <div className="mb-6 flex items-center gap-2 px-2 pt-2">
          <img src="/icons/icon.svg" alt="" className="size-8 rounded-xl" />
          <span className="text-lg font-semibold tracking-tight">LeadFlow</span>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5">
          {items.map((n, i) => (
            <div key={n.to}>
              {n.admin && !items[i - 1]?.admin && <div className="mx-3 my-3 h-px bg-border" />}
              <NavLink
                to={n.to}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
                    isActive && 'bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground',
                  )
                }
              >
                <n.icon className="size-4" />
                {t(n.label)}
              </NavLink>
            </div>
          ))}
        </nav>
        <UserMenu name={boot.user.name} role={boot.user.role} dark={dark} toggle={toggle} locale={locale} setLocale={setLocale} logout={logout} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/80 px-3 backdrop-blur lg:px-6">
          <img src="/icons/icon.svg" alt="" className="size-7 rounded-lg lg:hidden" />
          <button
            onClick={() => setSearch(true)}
            className="flex h-9 flex-1 items-center gap-2 rounded-xl border bg-card px-3 text-sm text-muted-foreground transition-colors hover:bg-muted sm:max-w-md"
          >
            <Search className="size-4" />
            <span className="truncate">{t('common.search')}</span>
            <kbd className="ms-auto hidden rounded border px-1.5 text-[10px] sm:inline">/</kbd>
          </button>
          <div className="ms-auto flex items-center gap-1">
            <Button size="sm" onClick={() => setNewLead(true)} className="hidden sm:inline-flex" title="N">
              <Plus /> {t('lead.new')}
            </Button>
            <Button size="icon" variant="ghost" className="sm:hidden" onClick={() => setNewLead(true)} aria-label={t('lead.new')}>
              <Plus />
            </Button>
            <NotificationBell />
            <div className="lg:hidden">
              <UserMenu compact name={boot.user.name} role={boot.user.role} dark={dark} toggle={toggle} locale={locale} setLocale={setLocale} logout={logout} adminLinks={boot.isAdmin} />
            </div>
          </div>
        </header>

        <OfflineBanner />
        <main className="flex-1 px-3 pb-24 pt-4 lg:px-6 lg:pb-8">
          <Outlet />
        </main>

        {/* Mobile bottom tab bar */}
        <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 backdrop-blur lg:hidden">
          <div className="grid grid-cols-4">
            {mobileTabs.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                className={({ isActive }) =>
                  cn('flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium text-muted-foreground', isActive && 'text-primary')
                }
              >
                <n.icon className="size-5" />
                {t(n.label)}
              </NavLink>
            ))}
          </div>
        </nav>
      </div>

      <Suspense fallback={null}>
        {leadCode && <LeadDrawer code={leadCode} onClose={closeLead} />}
        {newLead && <NewLeadDialog open onOpenChange={setNewLead} />}
        {search && <SearchDialog open onOpenChange={setSearch} />}
      </Suspense>
    </div>
    </StageDialogsProvider>
    </QuickLogProvider>
  );
}

function UserMenu(props: {
  name: string;
  role: string;
  dark: boolean;
  toggle: () => void;
  locale: Locale;
  setLocale: (l: Locale) => void;
  logout: () => void;
  compact?: boolean;
  adminLinks?: boolean;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className={cn('flex items-center gap-2 rounded-xl p-1.5 text-start hover:bg-muted', !props.compact && 'w-full p-2')}>
          <Avatar name={props.name} className="size-8" />
          {!props.compact && (
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{props.name}</span>
              <span className="block text-xs capitalize text-muted-foreground">{props.role}</span>
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {props.adminLinks && (
          <>
            {NAV.filter((n) => n.admin).map((n) => (
              <DropdownMenuItem key={n.to} onSelect={() => navigate(n.to)}>
                <n.icon /> {t(n.label)}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={() => navigate('/list')}>
              <LayoutList /> {t('nav.list')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={(e) => { e.preventDefault(); props.toggle(); }}>
          {props.dark ? <Sun /> : <Moon />} {t('common.theme')}
        </DropdownMenuItem>
        <DropdownMenuLabel className="flex items-center gap-2">
          <Globe className="size-3.5" /> {t('common.language')}
        </DropdownMenuLabel>
        <div className="flex gap-1 px-2 pb-2">
          {(['en', 'fr', 'ar'] as const).map((l) => (
            <button
              key={l}
              onClick={() => props.setLocale(l)}
              className={cn('flex-1 rounded-lg border py-1 text-xs uppercase', props.locale === l && 'border-primary bg-accent text-accent-foreground')}
            >
              {l}
            </button>
          ))}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={props.logout}>
          <LogOut /> {t('common.logout')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
