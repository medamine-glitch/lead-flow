import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, KeyRound, Plus, Search, Store, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { formatPhone } from '@shared/phone';
import { ImportDialog } from '@/components/resellers/ImportDialog';
import { ResellerForm, STATUS_COLOR, STATUS_LABEL, type ResellerRow } from '@/components/resellers/ResellerForm';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { api, ApiError } from '@/lib/api';
import { money, num } from '@/lib/format';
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
  resellers: (ResellerRow & { stats: ResellerStats })[];
  totals: { count: number; active: number; orders: number; revenue: number; profit: number };
  alert_days: number;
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
  const [sort, setSort] = useState<'revenue' | 'profit' | 'last' | 'name'>('revenue');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);

  const alertDays = useMutation({
    mutationFn: (v: number) => api('/settings', { method: 'PATCH', body: { reseller_alert_days: v } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['resellers'] }); toast.success('Alerte enregistrée'); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
  });

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (data?.resellers ?? []).filter(
      (r) => (!status || r.status === status) && (!needle || `${r.name} ${r.company} ${r.city} ${r.phone_raw} ${r.phone_e164} ${r.email}`.toLowerCase().includes(needle)),
    );
    const by = {
      revenue: (a: (typeof list)[0], b: (typeof list)[0]) => b.stats.revenue - a.stats.revenue,
      profit: (a: (typeof list)[0], b: (typeof list)[0]) => b.stats.profit - a.stats.profit,
      last: (a: (typeof list)[0], b: (typeof list)[0]) => (a.stats.days_since_order ?? 1e9) - (b.stats.days_since_order ?? 1e9),
      name: (a: (typeof list)[0], b: (typeof list)[0]) => (a.company || a.name).localeCompare(b.company || b.name),
    }[sort];
    return [...list].sort(by);
  }, [data, q, status, sort]);

  const alert = data?.alert_days ?? 0;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="me-auto text-xl font-semibold tracking-tight">Revendeurs</h1>
        <Button variant="outline" onClick={() => setImporting(true)}><Upload /> Importer</Button>
        <Button onClick={() => setCreating(true)}><Plus /> Nouveau revendeur</Button>
      </header>

      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}
      {isLoading && <Skeleton className="h-64" />}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Revendeurs" value={num(data.totals.count)} sub={`${num(data.totals.active)} actifs`} />
            <Tile label="Commandes confirmées" value={num(data.totals.orders)} />
            <Tile label="Chiffre d'affaires" value={money(data.totals.revenue, { compact: true })} />
            <Tile label="Profit" value={money(data.totals.profit, { compact: true })} good />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="ps-9" placeholder="Nom, société, ville, téléphone…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
            </div>
            <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Statut">
              <option value="">Tous les statuts</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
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
                    <Link key={r.id} to={`/resellers/${r.id}`} className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-muted/60 sm:flex-row sm:items-center sm:gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium">{r.company || r.name}</span>
                          <Badge color={STATUS_COLOR[r.status]}>{STATUS_LABEL[r.status] ?? r.status}</Badge>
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
                    </Link>
                  );
                })}
              </CardContent>
            </Card>
          )}
        </>
      )}

      {creating && <ResellerForm onClose={() => setCreating(false)} />}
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
