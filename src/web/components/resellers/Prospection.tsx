import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Phone, PhoneCall, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { formatPhone } from '@shared/phone';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { EmptyState } from '@/components/ui/misc';
import { useBoot } from '@/hooks/useBoot';
import { useOpenLead } from '@/hooks/useLeads';
import { relative } from '@/lib/format';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { activityOf, ResellerCallDialog } from './ResellerCallDialog';
import { CATEGORY_LABEL, CATEGORY_PLURAL, categoryOfRow, resellerName, WhatsAppButton, type ResellerRow, type RStatus } from './ResellerForm';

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

/**
 * Revendeurs / poseurs to contact (e.g. met at SIB 2026), grouped by their own status.
 * No reminders here: you call or WhatsApp them and set their status.
 */
export function Prospection({ rows, statuses }: { rows: Row[]; statuses: RStatus[] }) {
  const qc = useQueryClient();
  const boot = useBoot();
  const [logging, setLogging] = useState<Row | null>(null);
  const openLead = useOpenLead();
  const [group, setGroup] = useState(statuses[0]?.id ?? 'all');
  const [q, setQ] = useState('');
  const [city, setCity] = useState('');
  const [category, setCategory] = useState('');

  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => api(`/resellers/${id}`, { method: 'PATCH', body: { status } }),
    onMutate: ({ id, status }) => {
      // move the row right away
      qc.setQueryData<{ resellers: Row[] }>(['resellers'], (d) => (d ? { ...d, resellers: d.resellers.map((r) => (r.id === id ? { ...r, status } : r)) } : d));
    },
    onSuccess: () => toast.success('Statut changé'),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
    onSettled: () => qc.invalidateQueries({ queryKey: ['resellers'] }),
  });

  const scoped = useMemo(
    () =>
      rows.filter((r) => {
        const needle = q.trim().toLowerCase();
        return (
          (!city || (r.city || '—') === city) &&
          (!category || categoryOfRow(r) === category) &&
          (!needle || `${r.name} ${r.company} ${r.city} ${r.phone_raw} ${r.phone_e164} ${r.note} ${r.lead?.last_note ?? ''} ${r.lead?.last_outcome ?? ''}`.toLowerCase().includes(needle))
        );
      }),
    [rows, q, city, category],
  );
  const known = new Set(statuses.map((s) => s.id));
  const countOf = (id: string) => scoped.filter((r) => r.status === id).length;
  const others = scoped.filter((r) => !known.has(r.status));
  const list = (group === 'all' ? scoped : group === 'other' ? others : scoped.filter((r) => r.status === group))
    .slice()
    .sort((a, b) => (a.city || '~').localeCompare(b.city || '~') || resellerName(a).localeCompare(resellerName(b)));
  const cities = useMemo(() => [...new Set(rows.map((r) => r.city || '—'))].sort(), [rows]);
  const total = scoped.length;
  const tabs: (readonly [string, string, number])[] = [
    ...statuses.map((s) => [s.id, s.label, countOf(s.id)] as const),
    ...(others.length ? [['other', 'Autre statut', others.length] as const] : []),
    ['all', 'Tous', total] as const,
  ];

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardContent className="flex flex-col gap-2 p-4">
          <p className="text-sm font-semibold">{total} revendeurs et poseurs</p>
          <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" role="img" aria-label="Répartition par statut">
            {statuses.map((s) => {
              const n = countOf(s.id);
              return n ? <div key={s.id} title={`${s.label} : ${n}`} style={{ width: `${(n / Math.max(total, 1)) * 100}%`, background: s.color }} /> : null;
            })}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            {statuses.map((s) => (
              <span key={s.id} className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full" style={{ background: s.color }} /> {s.label} {countOf(s.id)}
              </span>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">Pas de relance pour les revendeurs : appelez ou écrivez sur WhatsApp, puis changez leur statut.</p>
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
          {Object.entries(CATEGORY_PLURAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
      </div>

      {list.length === 0 ? (
        <EmptyState icon={PhoneCall} title="Personne ici" hint="Changez d'onglet ou de filtre." />
      ) : (
        <Card>
          <CardContent className="divide-y p-0">
            {list.map((r) => {
              const phone = r.phone_e164 || r.lead?.phone_e164 || '';
              const l = r.lead;
              const out = l?.last_outcome ? boot.outcome(l.last_outcome) : undefined;
              const st = statuses.find((s) => s.id === r.status);
              return (
                <div key={r.id} className="flex flex-col gap-2 px-4 py-3 lg:flex-row lg:items-center lg:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{resellerName(r)}</span>
                      <Badge variant="outline">{CATEGORY_LABEL[categoryOfRow(r)]}</Badge>
                      {r.city && <span className="text-xs text-muted-foreground">· {r.city}</span>}
                      {activityOf(r) && <span className="text-xs text-muted-foreground">· {activityOf(r)}</span>}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">{[r.company && r.name, formatPhone(phone)].filter(Boolean).join(' · ')}</p>
                    {l?.last_note && <p className="mt-0.5 line-clamp-2 text-xs italic text-muted-foreground">« {l.last_note} »</p>}
                    {r.note && r.note !== l?.last_note && <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">Note : {r.note}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs lg:w-56">
                    {out ? <Badge color={out.color}>{out.label}</Badge> : !l?.last_note && <Badge variant="secondary">Pas encore appelé</Badge>}
                    {l?.last_call_at && <span className="text-muted-foreground">{relative(l.last_call_at)} · {l.call_attempts} appel{l.call_attempts > 1 ? 's' : ''}</span>}
                  </div>
                  <Select
                    className="h-8 w-full text-xs lg:w-44"
                    style={st ? { borderColor: st.color } : undefined}
                    value={r.status}
                    onChange={(e) => setStatus.mutate({ id: r.id, status: e.target.value })}
                    aria-label={`Statut de ${resellerName(r)}`}
                  >
                    {statuses.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    {!st && <option value={r.status}>{r.status}</option>}
                  </Select>
                  <div className="flex shrink-0 gap-1.5">
                    <Button size="sm" variant="outline" asChild>
                      <a href={`tel:${phone}`} onClick={() => setLogging(r)} aria-label={`Appeler ${resellerName(r)}`}><Phone /> Appeler</a>
                    </Button>
                    <WhatsAppButton phone={phone} />
                    <Button size="sm" onClick={() => setLogging(r)}><PhoneCall /> Résultat</Button>
                    {l && <Button size="icon-sm" variant="ghost" onClick={() => openLead(l.code)} aria-label="Fiche client" title="Fiche client"><ExternalLink /></Button>}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
      {logging && <ResellerCallDialog reseller={logging} statuses={statuses} lastNote={logging.lead?.last_note} onClose={() => setLogging(null)} />}
    </div>
  );
}
