import { useQuery } from '@tanstack/react-query';
import {
  ArrowRightLeft,
  BellOff,
  ChevronLeft,
  ChevronRight,
  FileClock,
  CircleDollarSign,
  ClipboardCheck,
  Handshake,
  ListChecks,
  History,
  MessageCircle,
  PhoneCall,
  ShoppingCart,
  StickyNote,
  Target,
  UserPlus,
  UserRoundCheck,
  type LucideIcon,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { SheetHistory } from '@/components/activity/SheetHistory';
import { GoalsCard, Ranking, useGoals } from '@/components/goals/Goals';
import { formatPhone } from '@shared/phone';
import { OutcomeBadge, StageBadge } from '@/components/lead/bits';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Avatar, EmptyState, Skeleton } from '@/components/ui/misc';
import { useBoot } from '@/hooks/useBoot';
import { useOpenLead } from '@/hooks/useLeads';
import { api } from '@/lib/api';
import { dateOnly, dateTime, money, timeOnly, todayKey } from '@/lib/format';
import { cn } from '@/lib/utils';

type Kind =
  | 'call'
  | 'note'
  | 'message'
  | 'lead_created'
  | 'lead_returned'
  | 'stage_changed'
  | 'assigned'
  | 'deal_created'
  | 'payment_added'
  | 'reminder_snoozed'
  | 'order_created'
  | 'order_reviewed';

interface Ev {
  id: string;
  at: string;
  user_id: string;
  kind: Kind;
  lead_code: string;
  lead_name: string;
  lead_phone: string;
  data: Record<string, unknown>;
}
interface Summary {
  user_id: string;
  name: string;
  calls: number;
  reached: number;
  notes: number;
  messages: number;
  leads_created: number;
  stage_changes: number;
  orders: number;
  first_at: string;
  last_at: string;
}

const KIND: Record<Kind, { icon: LucideIcon; label: string; tone: string }> = {
  call: { icon: PhoneCall, label: 'Appel', tone: 'bg-sky-500/15 text-sky-600' },
  note: { icon: StickyNote, label: 'Note', tone: 'bg-amber-500/15 text-amber-600' },
  message: { icon: MessageCircle, label: 'Message WhatsApp', tone: 'bg-emerald-500/15 text-emerald-600' },
  lead_created: { icon: UserPlus, label: 'Nouveau lead', tone: 'bg-violet-500/15 text-violet-600' },
  lead_returned: { icon: History, label: 'Lead revenu', tone: 'bg-violet-500/15 text-violet-600' },
  stage_changed: { icon: ArrowRightLeft, label: 'Étape changée', tone: 'bg-indigo-500/15 text-indigo-600' },
  assigned: { icon: UserRoundCheck, label: 'Attribué', tone: 'bg-slate-500/15 text-slate-600' },
  deal_created: { icon: Handshake, label: 'Vente', tone: 'bg-green-600/15 text-green-700' },
  payment_added: { icon: CircleDollarSign, label: 'Paiement', tone: 'bg-green-600/15 text-green-700' },
  reminder_snoozed: { icon: BellOff, label: 'Relance reportée', tone: 'bg-orange-500/15 text-orange-600' },
  order_created: { icon: ShoppingCart, label: 'Commande envoyée', tone: 'bg-teal-500/15 text-teal-700' },
  order_reviewed: { icon: ClipboardCheck, label: 'Commande validée', tone: 'bg-teal-500/15 text-teal-700' },
};

function shiftDay(day: string, n: number): string {
  return new Date(Date.parse(day + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
}

/** Admin: everything the team did on one day, newest first, with a summary per person. */
export default function Activity() {
  const boot = useBoot();
  const openLead = useOpenLead();
  const [params, setParams] = useSearchParams();
  const today = todayKey();
  const day = params.get('day') || today;
  const user = params.get('user') || 'all';
  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };
  const view = params.get('view') === 'goals' ? 'goals' : params.get('view') === 'sheet' ? 'sheet' : 'log';
  const goals = useGoals(day === today ? undefined : day, user !== 'all' && user !== 'system' ? user : undefined);
  const { data, isLoading, error } = useQuery({
    enabled: view === 'log',
    queryKey: ['activity', day, user],
    queryFn: () => api<{ day: string; events: Ev[]; summary: Summary[] }>(`/team/activity?day=${day}&user=${encodeURIComponent(user)}`),
    refetchInterval: day === today ? 60_000 : false,
  });
  const name = (id: string) => (id ? boot.userName(id) || 'Utilisateur supprimé' : 'Système');

  // group by hour for an easy-to-scan timeline
  const groups: { hour: string; items: Ev[] }[] = [];
  for (const e of data?.events ?? []) {
    const h = timeOnly(e.at).slice(0, 2) + 'h';
    const last = groups[groups.length - 1];
    if (last?.hour === h) last.items.push(e);
    else groups.push({ hour: h, items: [e] });
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="me-auto text-2xl font-semibold tracking-tight">Activité</h1>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label="Jour précédent" onClick={() => setParam('day', shiftDay(day, -1))}>
            <ChevronLeft />
          </Button>
          <Input type="date" value={day} max={today} onChange={(e) => setParam('day', e.target.value === today ? '' : e.target.value)} className="w-40" aria-label="Jour" />
          <Button variant="outline" size="icon" aria-label="Jour suivant" disabled={day >= today} onClick={() => setParam('day', shiftDay(day, 1) >= today ? '' : shiftDay(day, 1))}>
            <ChevronRight />
          </Button>
          {day !== today && (
            <Button variant="ghost" size="sm" onClick={() => setParam('day', '')}>
              Aujourd’hui
            </Button>
          )}
        </div>
        <Select value={user} onChange={(e) => setParam('user', e.target.value === 'all' ? '' : e.target.value)} className="w-44" aria-label="Personne">
          <option value="all">Toute l’équipe</option>
          {boot.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
          <option value="system">Système (site, WhatsApp, feuilles)</option>
        </Select>
      </header>
      <div className="flex max-w-full overflow-x-auto rounded-xl bg-muted p-1 text-sm scrollbar-none sm:self-start">
        {(
          [
            ['log', 'Journal', ListChecks],
            ['goals', 'Objectifs & points', Target],
            ['sheet', 'Feuille commandes', FileClock],
          ] as const
        ).map(([k, label, Icon]) => (
          <button key={k} onClick={() => setParam('view', k === 'log' ? '' : k)} className={cn('flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5', view === k && 'bg-card shadow-sm')}>
            <Icon className="size-4" /> {label}
          </button>
        ))}
      </div>
      <p className="-mt-2 text-sm text-muted-foreground">
        {dateOnly(day + 'T12:00:00Z')}
        {day === today && ' · se met à jour chaque minute'}
      </p>

      {view === 'sheet' && <SheetHistory />}

      {view === 'goals' && (
        <>
          {goals.isLoading && <Skeleton className="h-64" />}
          {goals.data && !goals.data.enabled && <p className="text-sm text-muted-foreground">Les objectifs sont désactivés (Paramètres › Objectifs).</p>}
          {goals.data?.enabled && (
            <div className="grid gap-3 lg:grid-cols-[3fr_2fr]">
              <div className="flex flex-col gap-3">
                {goals.data.people.map((p) => (
                  <GoalsCard key={p.user_id} p={p} compact />
                ))}
                {goals.data.people.length === 0 && <EmptyState icon={Target} title="Personne à suivre" hint="Ajoutez des agents dans Équipe." />}
              </div>
              <div>
                <Ranking data={goals.data} />
              </div>
            </div>
          )}
        </>
      )}

      {view === 'log' && error && <p className="text-sm text-destructive">{(error as Error).message}</p>}
      {view === 'log' && isLoading && <Skeleton className="h-64" />}

      {view === 'log' && data && data.summary.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {data.summary.map((s) => {
            const id = s.user_id || 'system';
            const on = user === id;
            return (
              <button
                key={id}
                onClick={() => setParam('user', on ? '' : id)}
                className={cn('flex flex-col gap-2 rounded-2xl border bg-card p-3 text-start transition-colors hover:border-primary/40', on && 'border-primary ring-1 ring-primary/40')}
                aria-pressed={on}
              >
                <span className="flex items-center gap-2">
                  <Avatar name={s.name} className="size-7 text-[10px]" />
                  <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {timeOnly(s.first_at)} → {timeOnly(s.last_at)}
                  </span>
                </span>
                <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {s.calls > 0 && (
                    <span>
                      <b className="text-foreground">{s.calls}</b> appels ({s.reached} joints)
                    </span>
                  )}
                  {s.messages > 0 && (
                    <span>
                      <b className="text-foreground">{s.messages}</b> messages
                    </span>
                  )}
                  {s.notes > 0 && (
                    <span>
                      <b className="text-foreground">{s.notes}</b> notes
                    </span>
                  )}
                  {s.leads_created > 0 && (
                    <span>
                      <b className="text-foreground">{s.leads_created}</b> leads
                    </span>
                  )}
                  {s.stage_changes > 0 && (
                    <span>
                      <b className="text-foreground">{s.stage_changes}</b> étapes
                    </span>
                  )}
                  {s.orders > 0 && (
                    <span>
                      <b className="text-foreground">{s.orders}</b> commandes
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {view === 'log' && data && data.events.length === 0 && <EmptyState icon={History} title="Aucune activité" hint="Rien n’a été fait ce jour-là (ou par cette personne)." />}

      {view === 'log' && groups.map((g) => (
        <section key={g.hour} className="flex flex-col gap-2">
          <h2 className="sticky top-14 z-10 -mx-1 bg-background/95 px-1 py-1 text-xs font-semibold text-muted-foreground backdrop-blur">{g.hour}</h2>
          <Card className="divide-y">
            {g.items.map((e) => (
              <EventRow key={e.id} e={e} who={name(e.user_id)} onOpen={() => e.lead_code && openLead(e.lead_code)} />
            ))}
          </Card>
        </section>
      ))}
    </div>
  );
}

function EventRow({ e, who, onOpen }: { e: Ev; who: string; onOpen: () => void }) {
  const k = KIND[e.kind];
  const Icon = k.icon;
  const d = e.data;
  const lead = e.lead_name || formatPhone(e.lead_phone) || e.lead_code;
  return (
    <button onClick={onOpen} className="flex w-full items-start gap-3 px-3 py-2.5 text-start transition-colors hover:bg-muted/60">
      <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl', k.tone)}>
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="font-medium">{who}</span>
          <span className="text-muted-foreground">{k.label.toLowerCase()}</span>
          {lead && <span className="truncate font-medium">· {lead}</span>}
          {e.kind === 'call' && <OutcomeBadge outcome={String(d.outcome ?? '')} />}
          {e.kind === 'stage_changed' && (
            <span className="inline-flex items-center gap-1">
              <StageBadge stage={String(d.from ?? '')} /> → <StageBadge stage={String(d.to ?? '')} />
            </span>
          )}
          {(e.kind === 'deal_created' || e.kind === 'payment_added') && Number(d.amount) > 0 && <span className="font-medium text-green-700">{money(Number(d.amount))}</span>}
          {(e.kind === 'order_created' || e.kind === 'order_reviewed') && (
            <span className="text-xs text-muted-foreground">
              {Number(d.tiles) || 0} dalles{Number(d.prix_final) ? ` · ${money(Number(d.prix_final))}` : ''}
              {e.kind === 'order_reviewed' && ` · ${d.status === 'approved' ? 'acceptée' : d.status === 'rejected' ? 'refusée' : String(d.status ?? '')}`}
            </span>
          )}
          {e.kind === 'lead_created' && !!d.source && <span className="text-xs text-muted-foreground">({String(d.source)})</span>}
        </span>
        <Detail e={e} />
      </span>
      <span className="tabular shrink-0 pt-0.5 text-xs text-muted-foreground">{timeOnly(e.at)}</span>
    </button>
  );
}

function Detail({ e }: { e: Ev }) {
  const d = e.data;
  const text =
    e.kind === 'call' ? String(d.note ?? '') : e.kind === 'note' || e.kind === 'message' ? String(d.body ?? '') : e.kind === 'stage_changed' && d.lost_reason ? `Raison : ${String(d.lost_reason)}` : e.kind === 'order_reviewed' ? String(d.review_note ?? '') : '';
  const followup = e.kind === 'call' && d.next_followup_at ? String(d.next_followup_at) : e.kind === 'reminder_snoozed' && d.until ? String(d.until) : '';
  if (!text && !followup) return null;
  return (
    <>
      {text && <span className="mt-0.5 line-clamp-3 block whitespace-pre-wrap text-sm text-muted-foreground">{text}</span>}
      {followup && <span className="mt-0.5 block text-xs text-muted-foreground">Relance : {dateTime(followup)}</span>}
    </>
  );
}
