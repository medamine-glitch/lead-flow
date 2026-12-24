import { CalendarClock, ExternalLink, MessageCircle, Phone, PhoneCall, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatPhone } from '@shared/phone';
import { useQuickLog } from '@/components/lead/QuickLogContext';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { EmptyState } from '@/components/ui/misc';
import { useBoot } from '@/hooks/useBoot';
import { useOpenLead } from '@/hooks/useLeads';
import { dateOnly, relative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CATEGORY_LABEL, categoryOfRow, type ResellerRow } from './ResellerForm';

export interface CallInfo {
  code: string;
  full_name: string;
  phone_e164: string;
  stage: string;
  updated_at: string;
  last_outcome: string;
  last_note: string;
  last_call_at: string;
  next_followup_at: string;
  call_attempts: number;
  assigned_to: string;
}
type Row = ResellerRow & { lead: CallInfo | null };

const NOT_REACHED = new Set(['no_answer', 'wrong_number']);
const endOfToday = () => {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.getTime();
};

type Group = 'today' | 'never' | 'later' | 'interested' | 'done' | 'all';

/** Who to call, what happened, what's next: the calling plan for the contacts met at a trade show (SIB 2026). */
export function Prospection({ rows }: { rows: Row[] }) {
  const boot = useBoot();
  const { openQuickLog, startCall } = useQuickLog();
  const openLead = useOpenLead();
  const [group, setGroup] = useState<Group>('today');
  const [q, setQ] = useState('');
  const [city, setCity] = useState('');
  const [category, setCategory] = useState('');
  const [owner, setOwner] = useState('');

  const eod = endOfToday();
  const classify = (r: Row): Exclude<Group, 'all'> => {
    const l = r.lead;
    if (!l) return 'never';
    if (l.stage === 'won' || l.stage === 'lost') return 'done';
    const called = (l.call_attempts || 0) > 0 || !!l.last_call_at;
    const due = l.next_followup_at ? Date.parse(l.next_followup_at) <= eod : false;
    if (!called) return 'never';
    if (due) return 'today';
    if (['interested', 'thinking'].includes(l.last_outcome)) return 'interested';
    return 'later';
  };

  const scoped = useMemo(
    () =>
      rows.filter((r) => {
        const needle = q.trim().toLowerCase();
        return (
          (!city || (r.city || '—') === city) &&
          (!category || categoryOfRow(r) === category) &&
          (!owner || r.lead?.assigned_to === owner) &&
          (!needle || `${r.name} ${r.company} ${r.city} ${r.phone_raw} ${r.phone_e164} ${r.lead?.last_note ?? ''}`.toLowerCase().includes(needle))
        );
      }),
    [rows, q, city, category, owner],
  );
  const groups = useMemo(() => {
    const g: Record<Exclude<Group, 'all'>, Row[]> = { today: [], never: [], later: [], interested: [], done: [] };
    for (const r of scoped) g[classify(r)].push(r);
    // to call today = follow-ups due + never called
    return g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped]);
  const todayList = [...groups.today, ...groups.never];
  const list = (group === 'all' ? scoped : group === 'today' ? todayList : groups[group]).slice().sort((a, b) => {
    // overdue follow-ups first, then never called, then by city
    const fa = a.lead?.next_followup_at ? Date.parse(a.lead.next_followup_at) : Infinity;
    const fb = b.lead?.next_followup_at ? Date.parse(b.lead.next_followup_at) : Infinity;
    return fa - fb || (a.city || '~').localeCompare(b.city || '~') || (a.company || a.name).localeCompare(b.company || b.name);
  });

  const total = scoped.length;
  const contacted = scoped.filter((r) => (r.lead?.call_attempts || 0) > 0 || r.lead?.last_call_at).length;
  const reached = scoped.filter((r) => r.lead?.last_outcome && !NOT_REACHED.has(r.lead.last_outcome)).length;
  const interested = scoped.filter((r) => ['interested', 'thinking', 'became_client'].includes(r.lead?.last_outcome ?? '') || r.lead?.stage === 'won').length;
  const cities = useMemo(() => [...new Set(rows.map((r) => r.city || '—'))].sort(), [rows]);

  const tabs: [Group, string, number][] = [
    ['today', "À appeler aujourd'hui", todayList.length],
    ['never', 'Jamais appelés', groups.never.length],
    ['later', 'Relances prévues', groups.later.length],
    ['interested', 'Intéressés', groups.interested.length],
    ['done', 'Terminés', groups.done.length],
    ['all', 'Tous', total],
  ];

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardContent className="flex flex-col gap-2 p-4">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
            <span className="font-semibold">Avancement : {contacted} / {total} appelés</span>
            <span className="text-muted-foreground">{reached} joints</span>
            <span className="text-emerald-600 dark:text-emerald-400">{interested} intéressés</span>
          </div>
          <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={contacted} aria-valuemax={total} aria-label="Contacts appelés">
            <div className="bg-emerald-500" style={{ width: `${total ? (interested / total) * 100 : 0}%` }} />
            <div className="bg-primary/60" style={{ width: `${total ? (Math.max(reached - interested, 0) / total) * 100 : 0}%` }} />
            <div className="bg-slate-400" style={{ width: `${total ? (Math.max(contacted - reached, 0) / total) * 100 : 0}%` }} />
          </div>
          <p className="text-[11px] text-muted-foreground">Vert : intéressés · bleu : joints · gris : appelés sans réponse. Chaque appel est enregistré sur la fiche client et crée la relance dans « Aujourd'hui ».</p>
        </CardContent>
      </Card>

      <div className="scrollbar-none -mx-1 flex gap-1 overflow-x-auto px-1">
        {tabs.map(([k, label, n]) => (
          <button key={k} type="button" onClick={() => setGroup(k)} aria-pressed={group === k} className={cn('shrink-0 rounded-full border px-3 py-1.5 text-sm transition-colors', group === k ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted')}>
            {label} <span className="tabular opacity-70">{n}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="ps-9" placeholder="Nom, société, téléphone, note…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
        </div>
        <Select className="w-auto" value={city} onChange={(e) => setCity(e.target.value)} aria-label="Ville">
          <option value="">Toutes les villes</option>
          {cities.map((c) => <option key={c} value={c}>{c === '—' ? 'Ville inconnue' : c}</option>)}
        </Select>
        <Select className="w-auto" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Catégorie">
          <option value="">Revendeurs et poseurs</option>
          {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}s</option>)}
        </Select>
        <Select className="w-auto" value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Responsable">
          <option value="">Toute l'équipe</option>
          {boot.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </Select>
      </div>

      {list.length === 0 ? (
        <EmptyState icon={PhoneCall} title={group === 'today' ? "Rien à appeler aujourd'hui" : 'Personne ici'} hint="Changez d'onglet ou de filtre." />
      ) : (
        <Card>
          <CardContent className="divide-y p-0">
            {list.map((r) => {
              const l = r.lead;
              const out = l?.last_outcome ? boot.outcome(l.last_outcome) : undefined;
              const due = l?.next_followup_at ? Date.parse(l.next_followup_at) : NaN;
              const overdue = Number.isFinite(due) && due < Date.now();
              const dueToday = Number.isFinite(due) && !overdue && due <= eod;
              const phone = l?.phone_e164 || r.phone_e164;
              return (
                <div key={r.id} className="flex flex-col gap-2 px-4 py-3 lg:flex-row lg:items-center lg:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{r.company || r.name}</span>
                      <Badge variant="outline">{CATEGORY_LABEL[categoryOfRow(r)]}</Badge>
                      {r.city && <span className="text-xs text-muted-foreground">· {r.city}</span>}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {[r.company && r.name, formatPhone(phone), l?.assigned_to && boot.userName(l.assigned_to)].filter(Boolean).join(' · ')}
                    </p>
                    {l?.last_note && <p className="mt-0.5 line-clamp-1 text-xs italic text-muted-foreground">« {l.last_note} »</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs lg:w-72">
                    {out ? <Badge color={out.color}>{out.label}</Badge> : <Badge variant="secondary">Pas encore appelé</Badge>}
                    {l?.last_call_at && <span className="text-muted-foreground">{relative(l.last_call_at)} · {l.call_attempts} appel{l.call_attempts > 1 ? 's' : ''}</span>}
                    {Number.isFinite(due) && (
                      <span className={cn('inline-flex items-center gap-1', overdue ? 'font-medium text-destructive' : dueToday ? 'font-medium text-amber-600' : 'text-muted-foreground')}>
                        <CalendarClock className="size-3.5" /> {overdue ? 'en retard · ' : dueToday ? "aujourd'hui · " : ''}{dateOnly(l!.next_followup_at)}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Button size="sm" variant="outline" asChild>
                      <a href={`tel:${phone}`} onClick={() => l && startCall(l)} aria-label={`Appeler ${r.company || r.name}`}><Phone /> Appeler</a>
                    </Button>
                    <Button size="icon-sm" variant="ghost" asChild>
                      <a href={`https://wa.me/${phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" aria-label="WhatsApp" title="WhatsApp"><MessageCircle /></a>
                    </Button>
                    {l && (
                      <>
                        <Button size="sm" onClick={() => openQuickLog(l)}><PhoneCall /> Résultat</Button>
                        <Button size="icon-sm" variant="ghost" onClick={() => openLead(l.code)} aria-label="Fiche client" title="Fiche client"><ExternalLink /></Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
