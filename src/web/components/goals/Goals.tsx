import { useQuery } from '@tanstack/react-query';
import { Check, ChevronDown, Crown, Flame, Medal, PartyPopper, Star, Target, Trophy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { formatPhone } from '@shared/phone';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar } from '@/components/ui/misc';
import { useBoot } from '@/hooks/useBoot';
import { useOpenLead } from '@/hooks/useLeads';
import { api } from '@/lib/api';
import { dateOnly, num } from '@/lib/format';
import { cn } from '@/lib/utils';

export type GoalKey = 'calls' | 'reached' | 'followups' | 'new_leads' | 'orders' | 'sales';
export interface Goal {
  key: GoalKey;
  target: number;
  done: number;
  met: boolean;
  smart: boolean;
  late?: number;
}
interface TodoLead {
  code: string;
  name: string;
  phone: string;
  late?: boolean;
}
export interface PersonScore {
  user_id: string;
  name: string;
  day: string;
  goals: Goal[];
  all_met: boolean;
  points: number;
  breakdown: { calls: number; reached: number; followups: number; new_leads: number; orders: number; sales: number; bonus: number };
  todo: { followups: TodoLead[]; new_leads: TodoLead[] };
  streak?: number;
}
interface RankRow {
  user_id: string;
  name: string;
  points: number;
  days_met: number;
}
export interface GoalsData {
  day: string;
  today: string;
  enabled: boolean;
  points: { call: number; reached: number; followup: number; new_lead: number; order: number; sale: number; day_bonus: number };
  people: PersonScore[];
  ranking: { week: RankRow[]; month: RankRow[]; weekFrom: string; monthFrom: string };
}

export const GOAL_LABEL: Record<GoalKey, string> = {
  calls: 'Appels',
  reached: 'Personnes jointes',
  followups: 'Relances du jour',
  new_leads: 'Nouveaux leads à appeler',
  orders: 'Commandes envoyées',
  sales: 'Ventes',
};

export function useGoals(day?: string, user?: string) {
  return useQuery({
    queryKey: ['goals', day ?? 'today', user ?? ''],
    queryFn: () => api<GoalsData>(`/goals?${new URLSearchParams({ ...(day ? { day } : {}), ...(user ? { user } : {}) })}`),
    refetchInterval: !day ? 60_000 : false,
  });
}

/** Progress for one goal line. */
function GoalRow({ g }: { g: Goal }) {
  const pctDone = Math.min(100, g.target ? (g.done / g.target) * 100 : 100);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 text-sm">
        <span className={cn('grid size-5 shrink-0 place-items-center rounded-full', g.met ? 'bg-green-600 text-white' : 'bg-muted text-muted-foreground')}>
          {g.met ? <Check className="size-3.5" /> : <Target className="size-3" />}
        </span>
        <span className="min-w-0 flex-1 truncate">
          {g.key === 'calls' && g.smart ? 'Appels du jour (clients à appeler)' : GOAL_LABEL[g.key]}
          {g.smart && <span className="ms-1.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">auto</span>}
        </span>
        <span className="tabular font-semibold">
          {num(g.done)} <span className="font-normal text-muted-foreground">/ {num(g.target)}</span>
        </span>
      </div>
      {g.key === 'calls' && g.smart && !!g.late && (
        <p className="text-xs text-muted-foreground">
          = <span className="font-medium text-destructive">{num(g.late)} en retard</span> (jours précédents) + {num(g.target - g.late)} aujourd’hui
        </p>
      )}
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={cn('h-full rounded-full transition-all duration-700', g.met ? 'bg-green-600' : 'bg-primary')} style={{ width: `${pctDone}%` }} />
      </div>
    </div>
  );
}

/**
 * One person's day: goals with progress, points, streak, what is still to do (tap to open the lead) and a
 * celebration when every goal is met. `celebrate` shows a toast the first time the day is completed.
 */
export function GoalsCard({ p, title, celebrate, compact }: { p: PersonScore; title?: string; celebrate?: boolean; compact?: boolean }) {
  const openLead = useOpenLead();
  const [showTodo, setShowTodo] = useState(!compact);
  const metCount = p.goals.filter((g) => g.met).length;
  const todo = [...p.todo.followups.map((l) => ({ ...l, kind: 'Relance' })), ...p.todo.new_leads.map((l) => ({ ...l, kind: 'Nouveau' }))].sort((a, b) => Number(!!b.late) - Number(!!a.late));

  useEffect(() => {
    if (!celebrate || !p.all_met) return;
    const key = `goals-done-${p.user_id}-${p.day}`;
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
    toast.success(`Objectifs du jour atteints ! +${p.breakdown.bonus} points bonus`, { icon: '🏆', duration: 8000 });
  }, [celebrate, p.all_met, p.user_id, p.day, p.breakdown.bonus]);

  return (
    <Card className={cn('overflow-hidden', p.all_met && 'border-green-600/50')}>
      <div className={cn('flex items-center gap-3 px-4 py-3', p.all_met ? 'bg-gradient-to-r from-green-600 to-emerald-500 text-white' : 'bg-gradient-to-r from-primary/15 to-transparent')}>
        {p.all_met ? <Trophy className="size-7 shrink-0 animate-bounce" /> : <Avatar name={p.name} className="size-8 text-[11px]" />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{title ?? p.name}</p>
          <p className={cn('text-xs', p.all_met ? 'text-white/90' : 'text-muted-foreground')}>
            {p.all_met ? 'Objectifs du jour atteints, bravo !' : p.goals.length ? `${metCount} / ${p.goals.length} objectifs atteints` : 'Pas d’objectif aujourd’hui'}
          </p>
        </div>
        {p.streak !== undefined && p.streak > 0 && (
          <span className={cn('flex items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold', p.all_met ? 'bg-white/20' : 'bg-orange-500/15 text-orange-600')} title="Jours de suite avec tous les objectifs atteints">
            <Flame className="size-3.5" /> {p.streak} j
          </span>
        )}
        <span className={cn('flex items-center gap-1 rounded-full px-2.5 py-1 text-sm font-bold', p.all_met ? 'bg-white/20' : 'bg-amber-400/20 text-amber-700 dark:text-amber-400')}>
          <Star className="size-4 fill-current" /> {num(p.points)}
        </span>
      </div>
      <CardContent className="flex flex-col gap-3 pt-4">
        {p.goals.map((g) => (
          <GoalRow key={g.key} g={g} />
        ))}
        {p.goals.length === 0 && <p className="text-sm text-muted-foreground">Aucun objectif fixé et rien à rappeler. Les objectifs se règlent dans Paramètres › Objectifs.</p>}
        <PointsLine p={p} />
        {todo.length > 0 && (
          <div className="rounded-xl border">
            <button className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm font-medium" onClick={() => setShowTodo((s) => !s)} aria-expanded={showTodo}>
              Reste à faire <span className="rounded-full bg-muted px-2 text-xs">{todo.length}</span>
              <ChevronDown className={cn('ms-auto size-4 transition-transform', showTodo && 'rotate-180')} />
            </button>
            {showTodo && (
              <ul className="max-h-64 divide-y overflow-y-auto border-t">
                {todo.map((l) => (
                  <li key={`${l.kind}-${l.code}`}>
                    <button onClick={() => openLead(l.code)} className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-muted/60">
                      <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] font-medium', l.kind === 'Relance' ? 'bg-violet-500/15 text-violet-600' : 'bg-sky-500/15 text-sky-600')}>{l.kind}</span>
                      {l.late && <span className="rounded-full bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">En retard</span>}
                      <span className="min-w-0 flex-1 truncate">{l.name || formatPhone(l.phone) || l.code}</span>
                      {l.name && <span className="text-xs text-muted-foreground">{formatPhone(l.phone)}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function PointsLine({ p }: { p: PersonScore }) {
  const b = p.breakdown;
  const parts = [
    b.calls && `${b.calls} appels`,
    b.reached && `${b.reached} joints`,
    b.followups && `${b.followups} relances`,
    b.new_leads && `${b.new_leads} nouveaux`,
    b.orders && `${b.orders} commandes`,
    b.sales && `${b.sales} ventes`,
    b.bonus && `${b.bonus} bonus`,
  ].filter(Boolean);
  if (!parts.length) return null;
  return <p className="text-[11px] text-muted-foreground">Points : {parts.join(' + ')}</p>;
}

/** Team ranking for the week and the month. */
export function Ranking({ data, me }: { data: GoalsData; me?: string }) {
  const [period, setPeriod] = useState<'week' | 'month'>('week');
  const rows = data.ranking[period];
  const icons = [Crown, Medal, Medal];
  const tones = ['text-amber-500', 'text-slate-400', 'text-orange-700'];
  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2">
        <div className="min-w-0 flex-1">
          <CardTitle className="flex items-center gap-2">
            <Trophy className="size-5 text-amber-500" /> Classement
          </CardTitle>
          <CardDescription>Depuis le {dateOnly((period === 'week' ? data.ranking.weekFrom : data.ranking.monthFrom) + 'T12:00:00Z')}</CardDescription>
        </div>
        <div className="flex rounded-xl bg-muted p-1 text-sm">
          {(['week', 'month'] as const).map((k) => (
            <button key={k} onClick={() => setPeriod(k)} className={cn('rounded-lg px-3 py-1', period === k && 'bg-card shadow-sm')}>
              {k === 'week' ? 'Semaine' : 'Mois'}
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-1.5">
        {rows.map((r, i) => {
          const Icon = icons[i];
          return (
            <div key={r.user_id} className={cn('flex items-center gap-3 rounded-xl px-2 py-2', r.user_id === me && 'bg-primary/10 ring-1 ring-primary/30')}>
              <span className="grid w-6 place-items-center text-sm font-semibold text-muted-foreground">{i < 3 && r.points > 0 ? <Icon className={cn('size-5', tones[i])} /> : i + 1}</span>
              <Avatar name={r.name} className="size-7 text-[10px]" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.name}</span>
              <span className="flex items-center gap-1 text-xs text-muted-foreground" title="Jours avec tous les objectifs atteints">
                <PartyPopper className="size-3.5" /> {r.days_met}
              </span>
              <span className="tabular flex w-16 items-center justify-end gap-1 font-semibold">
                <Star className="size-3.5 fill-amber-400 text-amber-400" /> {num(r.points)}
              </span>
            </div>
          );
        })}
        {rows.length === 0 && <p className="text-sm text-muted-foreground">Personne pour l’instant.</p>}
      </CardContent>
    </Card>
  );
}

/** Today page block: my goals + team ranking (hidden when goals are off or I'm not a player). */
export function MyGoals() {
  const boot = useBoot();
  const { data } = useGoals(undefined, boot.isAdmin ? boot.user.id : undefined);
  const me = data?.people.find((p) => p.user_id === boot.user.id);
  if (!data?.enabled || !me) return null;
  return (
    <div className="grid gap-3 lg:grid-cols-[3fr_2fr]">
      <GoalsCard p={me} title="Mes objectifs du jour" celebrate compact />
      <Ranking data={data} me={boot.user.id} />
    </div>
  );
}
