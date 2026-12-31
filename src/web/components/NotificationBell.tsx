import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellRing, CheckCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { Notification } from '@shared/types';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown';
import { useBoot } from '@/hooks/useBoot';
import { useOpenLead } from '@/hooks/useLeads';
import { api } from '@/lib/api';
import { relative } from '@/lib/format';
import { enablePush, pushSupported } from '@/lib/push';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

// once per page load: a phone that already allowed notifications re-registers itself
// (a lost or expired registration otherwise stays silent, since the "enable" button is gone)
let resubscribed = false;
const isIos = () => /iPhone|iPad|iPod/i.test(navigator.userAgent);

export function NotificationBell() {
  const { t } = useI18n();
  const boot = useBoot();
  const qc = useQueryClient();
  const openLead = useOpenLead();
  const [perm, setPerm] = useState(() => (pushSupported() ? Notification.permission : 'denied'));
  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<{ items: Notification[]; unread: number }>('/notifications'),
    refetchInterval: 30_000,
  });
  const markRead = useMutation({
    mutationFn: (ids?: string[]) => api('/notifications/read', { body: { ids } }),
    onMutate: (ids) => {
      qc.setQueryData<{ items: Notification[]; unread: number }>(['notifications'], (old) =>
        old ? { items: old.items.map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n)), unread: ids ? Math.max(0, old.unread - ids.length) : 0 } : old,
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const unread = data?.unread ?? 0;
  useEffect(() => {
    if (resubscribed || !boot.vapidPublicKey || !pushSupported() || Notification.permission !== 'granted') return;
    resubscribed = true;
    enablePush(boot.vapidPublicKey).catch(() => {});
  }, [boot.vapidPublicKey]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`${t('common.notifications')} (${unread})`}>
          {unread > 0 ? <BellRing /> : <Bell />}
          {unread > 0 && (
            <span className="absolute end-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-1.5rem)]">
        <div className="flex items-center justify-between">
          <DropdownMenuLabel>{t('common.notifications')}</DropdownMenuLabel>
          {unread > 0 && (
            <button onClick={() => markRead.mutate(undefined)} className="me-2 flex items-center gap-1 text-xs text-primary">
              <CheckCheck className="size-3.5" /> {t('common.markAllRead')}
            </button>
          )}
        </div>
        {perm === 'default' && boot.vapidPublicKey && (
          <DropdownMenuItem
            onSelect={async (e) => {
              e.preventDefault();
              const ok = await enablePush(boot.vapidPublicKey).catch(() => false);
              setPerm(Notification.permission);
              if (ok) toast.success('Push notifications enabled');
            }}
            className="mb-1 bg-accent text-accent-foreground"
          >
            <BellRing /> {t('common.enablePush')}
          </DropdownMenuItem>
        )}
        {boot.vapidPublicKey && !pushSupported() && (
          <p className="mx-2 mb-1 rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            {isIos()
              ? "Notifications sur iPhone : dans Safari, touchez Partager → « Sur l'écran d'accueil », puis ouvrez LeadFlow depuis l'icône et activez les notifications ici."
              : 'Ce navigateur ne reçoit pas les notifications. Utilisez Chrome (Android) ou installez l’app.'}
          </p>
        )}
        {pushSupported() && perm === 'denied' && (
          <p className="mx-2 mb-1 rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            Notifications bloquées sur cet appareil : autorisez-les pour ce site dans les réglages du navigateur (cadenas à côté de l’adresse → Notifications), puis rechargez.
          </p>
        )}
        <DropdownMenuSeparator />
        {(data?.items ?? []).length === 0 && <p className="p-4 text-center text-sm text-muted-foreground">{t('common.noNotifications')}</p>}
        {(data?.items ?? []).slice(0, 20).map((n) => (
          <DropdownMenuItem
            key={n.id}
            onSelect={() => {
              if (!n.read) markRead.mutate([n.id]);
              if (n.lead_code) openLead(n.lead_code);
            }}
            className={cn('flex-col items-start gap-0.5', !n.read && 'bg-accent/50')}
          >
            <span className="flex w-full items-center gap-2 text-sm font-medium">
              {!n.read && <span className="size-1.5 shrink-0 rounded-full bg-primary" />}
              <span className="truncate">{n.title}</span>
              <span className="ms-auto shrink-0 text-[10px] font-normal text-muted-foreground">{relative(n.created_at)}</span>
            </span>
            {n.body && <span className={cn("text-xs text-muted-foreground", n.kind === "sheet_changed" ? "whitespace-pre-line" : "line-clamp-2")}>{n.body}</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
