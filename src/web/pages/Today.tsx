import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlarmClock, Check, CircleAlert, Clock, MessageCircle, Phone, PhoneCall, PartyPopper, Sparkles, Sun } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import type { LeadCard } from '@shared/types';
import { formatPhone } from '@shared/phone';
import { OutcomeBadge, SourceIcon, waLink } from '@/components/lead/bits';
import { useQuickLog } from '@/components/lead/QuickLogContext';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown';
import { Input } from '@/components/ui/input';
import { Avatar, EmptyState, Skeleton } from '@/components/ui/misc';
import { useBoot } from '@/hooks/useBoot';
import { POLL_MS, useOpenLead } from '@/hooks/useLeads';
import { api, ApiError } from '@/lib/api';
import { fromLocalInput, relative, timeOnly } from '@/lib/format';
import { useI18n, type TKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { MyGoals } from '@/components/goals/Goals';

interface Row {
  lead: LeadCard;
  reminder: { id: string; due_at: string; kind: string; note: string } | null;
}
interface TodayData {
  overdue: Row[];
  due_now: Row[];
  later_today: Row[];
  uncalled: Row[];
  awaiting: Row[];
  counts: Record<string, number>;
}

const SECTIONS: { key: keyof Omit<TodayData, 'counts'>; label: TKey; icon: typeof Clock; tone: string }[] = [
  { key: 'overdue', label: 'today.overdue', icon: CircleAlert, tone: 'text-destructive' },
  { key: 'due_now', label: 'today.dueNow', icon: AlarmClock, tone: 'text-amber-500' },
  { key: 'uncalled', label: 'today.uncalled', icon: Sparkles, tone: 'text-sky-500' },
  { key: 'later_today', label: 'today.later', icon: Clock, tone: 'text-muted-foreground' },
  { key: 'awaiting', label: 'today.awaiting', icon: MessageCircle, tone: 'text-[#25D366]' },
];

export default function Today() {
  const { t } = useI18n();
  const boot = useBoot();
  const [mine, setMine] = useState(!boot.isAdmin);
  const { data, isLoading } = useQuery({ queryKey: ['today', mine], queryFn: () => api<TodayData>(`/today${mine ? '?mine=1' : ''}`), refetchInterval: POLL_MS });
  const total = data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : 0;
  const hour = new Date().getHours();

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Sun className="size-4" /> {hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}, {boot.user.name.split(' ')[0]}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">{t('today.title')}</h1>
        </div>
        {boot.isAdmin && (
          <div className="flex rounded-xl bg-muted p-1 text-sm">
            <button onClick={() => setMine(true)} className={cn('rounded-lg px-3 py-1', mine && 'bg-card shadow-sm')}>Mine</button>
            <button onClick={() => setMine(false)} className={cn('rounded-lg px-3 py-1', !mine && 'bg-card shadow-sm')}>Team</button>
          </div>
        )}
      </header>

      {!boot.isAdmin && <MyGoals />}

      {data && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {SECTIONS.map((s) => (
            <a key={s.key} href={`#${s.key}`} className="rounded-2xl border bg-card p-3 shadow-sm">
              <p className={cn('tabular text-2xl font-semibold', data.counts[s.key] > 0 && s.key === 'overdue' && 'text-destructive')}>{data.counts[s.key]}</p>
              <p className="truncate text-[11px] text-muted-foreground">{t(s.label)}</p>
            </a>
          ))}
        </div>
      )}

      {isLoading && [0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}
      {data && total === 0 && <EmptyState icon={PartyPopper} title={t('today.empty')} />}
      {data &&
        SECTIONS.map((s) =>
          data[s.key].length === 0 ? null : (
            <section key={s.key} id={s.key} className="flex flex-col gap-2">
              <h2 className={cn('flex items-center gap-2 text-sm font-semibold', s.tone)}>
                <s.icon className="size-4" /> {t(s.label)} <span className="rounded-full bg-muted px-2 text-xs text-muted-foreground">{data[s.key].length}</span>
              </h2>
              {data[s.key].map((r) => (
                <TodayRow key={`${s.key}-${r.lead.code}`} row={r} section={s.key} />
              ))}
            </section>
          ),
        )}
    </div>
  );
}

function TodayRow({ row, section }: { row: Row; section: string }) {
  const { t } = useI18n();
  const boot = useBoot();
  const qc = useQueryClient();
  const openLead = useOpenLead();
  const { openQuickLog, startCall } = useQuickLog();
  const [picking, setPicking] = useState(false);
  const l = row.lead;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['today'] });
      qc.invalidateQueries({ queryKey: ['goals'] });
    qc.invalidateQueries({ queryKey: ['leads'] });
  };
  const snooze = useMutation({
    mutationFn: (until: string) => api(`/reminders/${row.reminder!.id}/snooze`, { body: { until } }),
    onSuccess: () => {
      toast.success('Snoozed');
      setPicking(false);
      refresh();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed'),
  });
  const done = useMutation({
    mutationFn: () => api(`/reminders/${row.reminder!.id}/done`, { method: 'POST' }),
    onSuccess: refresh,
  });

  return (
    <div className={cn('flex flex-col gap-2 rounded-2xl border bg-card p-3 shadow-sm sm:flex-row sm:items-center', section === 'overdue' && 'border-destructive/40')}>
      <button onClick={() => openLead(l.code)} className="flex min-w-0 flex-1 items-center gap-3 text-start">
        <Avatar name={l.full_name || l.phone_e164} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 font-medium">
            <span className="truncate">{l.full_name || formatPhone(l.phone_e164)}</span>
            <SourceIcon source={l.source} />
            {l.unread > 0 && <span className="size-2 rounded-full bg-[#25D366]" />}
          </span>
          <span className="tabular block text-xs text-muted-foreground">{formatPhone(l.phone_e164)}</span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            <OutcomeBadge outcome={l.last_outcome} />
            {l.call_attempts > 0 && (
              <span className="inline-flex items-center gap-0.5 text-muted-foreground">
                <PhoneCall className="size-3" /> {l.call_attempts}
              </span>
            )}
            {row.reminder && (
              <span className={cn('font-medium', section === 'overdue' ? 'text-destructive' : 'text-muted-foreground')}>
                {section === 'uncalled' ? `new ${relative(l.created_at)}` : `${timeOnly(row.reminder.due_at)} · ${relative(row.reminder.due_at)}`}
              </span>
            )}
            {!row.reminder && section === 'uncalled' && <span className="text-muted-foreground">new {relative(l.created_at)}</span>}
            {section === 'awaiting' && <span className="text-muted-foreground">wrote {relative(l.last_inbound_at)}</span>}
          </span>
          {l.last_note && <span className="mt-1 block truncate text-xs text-muted-foreground">“{l.last_note}”</span>}
        </span>
      </button>
      <div className="flex items-center gap-1.5">
        <Button asChild variant="outline" size="icon" aria-label={t('lead.call')}>
          <a href={`tel:${l.phone_e164}`} onClick={() => startCall(l)}>
            <Phone />
          </a>
        </Button>
        <Button asChild variant="outline" size="icon" aria-label="WhatsApp" className="text-[#25D366]">
          {section === 'awaiting' ? (
            <a href={`/chats?c=${l.code}`}>
              <MessageCircle />
            </a>
          ) : (
            <a href={waLink(l.phone_e164)} target="_blank" rel="noreferrer">
              <MessageCircle />
            </a>
          )}
        </Button>
        <Button onClick={() => openQuickLog(l)} className="flex-1 sm:flex-none">
          <PhoneCall /> {t('lead.logCall')}
        </Button>
        {row.reminder && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={t('common.snooze')}>
                <AlarmClock />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => snooze.mutate('1h')}>{t('common.in1h')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => snooze.mutate('tomorrow')}>{t('common.tomorrow')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setPicking(true)}>{t('common.pickDate')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => done.mutate()}>
                <Check /> {t('common.done')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {picking && (
        <form
          className="flex w-full gap-2 sm:w-auto"
          onSubmit={(e) => {
            e.preventDefault();
            const v = (e.currentTarget.elements.namedItem('when') as HTMLInputElement).value;
            const iso = fromLocalInput(v);
            if (iso) snooze.mutate(iso);
          }}
        >
          <Input name="when" type="datetime-local" required autoFocus />
          <Button type="submit">OK</Button>
        </form>
      )}
      <span className="sr-only">{boot.userName(l.assigned_to)}</span>
    </div>
  );
}
