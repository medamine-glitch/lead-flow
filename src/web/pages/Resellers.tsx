import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, KeyRound, List, Phone, PhoneCall, Plus, RefreshCw, Search, Settings2, Store, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Prospection, type CallInfo } from '@/components/resellers/Prospection';
import { toast } from 'sonner';
import { formatPhone } from '@shared/phone';
import { ImportDialog } from '@/components/resellers/ImportDialog';
import { CATEGORY_LABEL, CATEGORY_PLURAL, categoryOfRow, ResellerForm, resellerName, StatusBadge, StatusEditor, WhatsAppButton, type ResellerRow, type RStatus } from '@/components/resellers/ResellerForm';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { api, ApiError } from '@/lib/api';
import { money, num, relative } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface ResellerStats {
  orders: number;
  open: number;
  tiles: number;
  m2: number;
  revenue: number;
  cost: number;
  profit: number;
  avg_order: number;
  last_order_at: string;
  days_since_order: number | null;
}

interface ListData {
  resellers: (ResellerRow & { stats: ResellerStats; lead: CallInfo | null })[];
  totals: { count: number; active: number; orders: number; revenue: number; profit: number };
  alert_days: number;
  statuses: RStatus[];
}

export function sinceLabel(days: number | null) {
  if (days === null) return 'aucune commande';
  if (days === 0) return "aujourd'hui";
  return days === 1 ? 'hier' : `il y a ${days} j`;
}

export default function Resellers() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ['resellers'], queryFn: () => api<ListData>('/resellers') });
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<'revenue' | 'profit' | 'last' | 'name'>('revenue');
  const [creating, setCreating] = useState(false);
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'prospection' ? 'prospection' : 'list';
  const [importing, setImporting] = useState(false);
  const [editingStatuses, setEditingStatuses] = useState(false);
  const navigate = useNavigate();
  const statuses = data?.statuses ?? [];

  const alertDays = useMutation({
    mutationFn: (v: number) => api('/settings', { method: 'PATCH', body: { reseller_alert_days: v } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['resellers'] }); toast.success('Alerte enregistrée'); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
  });

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (data?.resellers ?? []).filter(
      (r) => (!status || r.status === status) && (!category || categoryOfRow(r) === category) && (!needle || `${r.name} ${r.company} ${r.city} ${r.phone_raw} ${r.phone_e164} ${r.email}`.toLowerCase().includes(needle)),
    );
    const by = {
      revenue: (a: (typeof list)[0], b: (typeof list)[0]) => b.stats.revenue - a.stats.revenue,
      profit: (a: (typeof list)[0], b: (typeof list)[0]) => b.stats.profit - a.stats.profit,
      last: (a: (typeof list)[0], b: (typeof list)[0]) => (a.stats.days_since_order ?? 1e9) - (b.stats.days_since_order ?? 1e9),
      name: (a: (typeof list)[0], b: (typeof list)[0]) => (a.company || a.name).localeCompare(b.company || b.name),
    }[sort];
    return [...list].sort(by);
  }, [data, q, status, category, sort]);
  const countOf = (c: string) => (data?.resellers ?? []).filter((r) => categoryOfRow(r) === c).length;

  const alert = data?.alert_days ?? 0;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="me-auto text-xl font-semibold tracking-tight">Revendeurs & poseurs</h1>
        <Button variant="outline" onClick={() => setEditingStatuses(true)} disabled={!data}><Settings2 /> Statuts</Button>
        <Button variant="outline" onClick={() => setImporting(true)}><Upload /> Importer</Button>
        <Button onClick={() => setCreating(true)}><Plus /> Nouveau revendeur</Button>
      </header>

      <SyncBar />
      <div className="flex w-fit gap-1 rounded-xl bg-muted p-1 text-sm">
        {([['list', 'Liste & chiffres', List], ['prospection', 'Prospection (appels)', PhoneCall]] as const).map(([k, label, Icon]) => (
          <button
            key={k}
            type="button"
            onClick={() => setParams(k === 'list' ? {} : { view: k }, { replace: true })}
            aria-pressed={view === k}
            className={cn('flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors', view === k ? 'bg-card font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground')}
          >
            <Icon className="size-4" /> {label}
          </button>
        ))}
      </div>
      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}
      {isLoading && <Skeleton className="h-64" />}

      {data && view === 'prospection' && <Prospection rows={data.resellers} statuses={statuses} />}

      {data && view === 'list' && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Partenaires" value={num(data.totals.count)} sub={`${num(data.totals.active)} actifs`} />
            <Tile label="Commandes confirmées" value={num(data.totals.orders)} />
            <Tile label="Chiffre d'affaires" value={money(data.totals.revenue, { compact: true })} />
            <Tile label="Profit" value={money(data.totals.profit, { compact: true })} good />
          </div>

          <div className="flex max-w-full gap-1 overflow-x-auto rounded-xl bg-muted p-1 text-sm sm:w-fit">
            {[['', `Tous (${data.resellers.length})`], ...Object.entries(CATEGORY_PLURAL).map(([k, v]) => [k, `${v} (${countOf(k)})`])].map(([k, label]) => (
              <button key={k} type="button" onClick={() => setCategory(k)} aria-pressed={category === k} className={cn('shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 transition-colors', category === k ? 'bg-card font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="ps-9" placeholder="Nom, société, ville, téléphone…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
            </div>
            <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Statut">
              <option value="">Tous les statuts</option>
              {statuses.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </Select>
            <Select className="w-auto" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Trier">
              <option value="revenue">Trier : chiffre d'affaires</option>
              <option value="profit">Trier : profit</option>
              <option value="last">Trier : dernière commande</option>
              <option value="name">Trier : nom</option>
            </Select>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Notification quand un revendeur actif ne commande plus">
              <BellRing className="size-4" /> Alerte après
              <Select className="h-8 w-auto text-xs" value={String(alert)} onChange={(e) => alertDays.mutate(Number(e.target.value))} aria-label="Alerte inactivité">
                {[0, 15, 30, 45, 60, 90].map((d) => <option key={d} value={d}>{d ? `${d} jours` : 'jamais'}</option>)}
              </Select>
              sans commande
            </label>
          </div>

          {rows.length === 0 ? (
            <EmptyState icon={Store} title={data.resellers.length ? 'Aucun résultat' : 'Aucun revendeur'} hint={data.resellers.length ? 'Changez la recherche ou le filtre.' : 'Ajoutez-en un, ou importez votre feuille de revendeurs.'} />
          ) : (
            <Card>
              <CardContent className="divide-y p-0">
                {rows.map((r) => {
                  const idle = r.status === 'active' && alert > 0 && r.stats.days_since_order !== null && r.stats.days_since_order >= alert;
                  return (
                    <div
                      key={r.id}
                      role="link"
                      tabIndex={0}
                      onClick={() => navigate(`/resellers/${r.id}`)}
                      onKeyDown={(e) => e.key === 'Enter' && navigate(`/resellers/${r.id}`)}
                      className="flex cursor-pointer flex-col gap-2 px-4 py-3 transition-colors hover:bg-muted/60 sm:flex-row sm:items-center sm:gap-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <Link to={`/resellers/${r.id}`} onClick={(e) => e.stopPropagation()} className="truncate font-medium hover:underline">{resellerName(r)}</Link>
                          <Badge variant="outline">{CATEGORY_LABEL[categoryOfRow(r)]}</Badge>
                          <StatusBadge statuses={statuses} id={r.status} />
                          {r.portal && <Badge variant="outline" title="Accès au portail"><KeyRound className="size-3" /> portail</Badge>}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {[r.company && r.name, r.city, formatPhone(r.phone_e164)].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <div className="grid grid-cols-4 gap-3 text-xs sm:w-[30rem]">
                        <Stat label="Commandes" value={num(r.stats.orders)} />
                        <Stat label="CA" value={money(r.stats.revenue, { compact: true })} />
                        <Stat label="Profit" value={money(r.stats.profit, { compact: true })} />
                        <Stat label="Dernière" value={sinceLabel(r.stats.days_since_order)} warn={idle} />
                      </div>
                      <div className="flex shrink-0 gap-1.5">
                        <Button size="sm" variant="outline" asChild>
                          <a href={`tel:${r.phone_e164}`} onClick={(e) => e.stopPropagation()} aria-label={`Appeler ${resellerName(r)}`}><Phone /> Appeler</a>
                        </Button>
                        <WhatsAppButton phone={r.phone_e164} />
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}
        </>
      )}

      {creating && <ResellerForm statuses={statuses} onClose={() => setCreating(false)} />}
      {editingStatuses && data && <StatusEditor statuses={statuses} onClose={() => setEditingStatuses(false)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </div>
  );
}

export function Tile({ label, value, sub, good, warn }: { label: string; value: string; sub?: string; good?: boolean; warn?: boolean }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={cn('tabular mt-1 text-xl font-semibold', good && 'text-emerald-600 dark:text-emerald-400', warn && 'text-destructive')}>{value}</p>
        {sub && <p className="text-[11px] text-muted-foreground">{sub}</p>}
      </CardContent>
    </Card>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn('tabular truncate font-medium', warn && 'text-destructive')}>{value}</div>
    </div>
  );
}

interface SyncState {
  config: { enabled: boolean; url: string; tab: string; mapping: Record<string, string>; keep_extra: boolean };
  last: { at: string; tab: string; rows: number; changed: number; created: number; updated: number; skipped: number; last_change_at?: string; error?: string } | null;
}

/** Status of the automatic Google Sheet sync, with "sync now" and "stop". */
function SyncBar() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['reseller-sync'], queryFn: () => api<SyncState>('/resellers/sync'), refetchInterval: 60_000 });
  const done = () => {
    qc.invalidateQueries({ queryKey: ['reseller-sync'] });
    qc.invalidateQueries({ queryKey: ['resellers'] });
  };
  const run = useMutation({
    mutationFn: () => api<{ last: SyncState['last'] }>('/resellers/sync/run', { method: 'POST' }),
    onSuccess: (r) => {
      done();
      if (r.last?.error) toast.error(r.last.error);
      else toast.success(r.last?.changed ? `${r.last.created} ajoutés · ${r.last.updated} mis à jour` : 'Déjà à jour');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
  });
  const stop = useMutation({
    mutationFn: () => api('/resellers/sync', { method: 'PUT', body: { ...data!.config, enabled: false } }),
    onSuccess: () => { done(); toast.success('Synchronisation arrêtée'); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
  });
  if (!data?.config.enabled) return null;
  const l = data.last;
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2 text-xs', l?.error ? 'border-destructive/40 bg-destructive/5' : 'bg-primary/5')}>
      <RefreshCw className="size-4 text-primary" />
      <span>
        <b>Synchronisé avec Google Sheet</b>{data.config.tab ? ` (onglet « ${data.config.tab} »)` : ''} toutes les 5 minutes
        {l && !l.error && <> · {l.rows} lignes{l.last_change_at ? ` · dernier changement reçu ${relative(l.last_change_at)}` : ''}</>}
      </span>
      {l?.error && <span className="text-destructive">Erreur : {l.error}</span>}
      <span className="ms-auto flex gap-1">
        <Button size="sm" variant="ghost" disabled={run.isPending} onClick={() => run.mutate()}>Synchroniser maintenant</Button>
        <Button size="sm" variant="ghost" asChild><a href={data.config.url} target="_blank" rel="noreferrer">Ouvrir la feuille</a></Button>
        <Button size="sm" variant="ghost" className="text-destructive" disabled={stop.isPending} onClick={() => stop.mutate()}>Arrêter</Button>
      </span>
    </div>
  );
}
