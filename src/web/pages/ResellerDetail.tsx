import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, KeyRound, Mail, MapPin, Pencil, Phone } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { formatPhone } from '@shared/phone';
import { CATEGORY_LABEL, categoryOfRow, ResellerForm, resellerName, StatusBadge, WhatsAppButton, type ResellerRow, type RStatus } from '@/components/resellers/ResellerForm';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/misc';
import { useOpenLead } from '@/hooks/useLeads';
import { api, ApiError } from '@/lib/api';
import { dateOnly, money, num, relative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { sinceLabel, Tile, type ResellerStats } from './Resellers';

interface Detail {
  reseller: ResellerRow;
  stats: ResellerStats;
  paid: number;
  months: { month: string; revenue: number; profit: number; orders: number }[];
  deals: { id: string; title: string; status: string; at: string; tiles: number; colors: Record<string, number>; sold: number; cost: number; profit: number }[];
  orders: { id: string; status: string; date: string; tiles: number; prix_final: number; note: string; review_note: string; created_at: string }[];
  alert_days: number;
  statuses: RStatus[];
}

const axis = { stroke: 'var(--chart-axis)', fontSize: 11, tickLine: false, axisLine: false } as const;
const tooltipStyle = { contentStyle: { background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: 12, fontSize: 12, color: 'hsl(var(--popover-foreground))' }, cursor: { fill: 'hsl(var(--muted))', opacity: 0.6 } };
const ORDER_STATUS: Record<string, { label: string; color: string }> = {
  pending: { label: 'À valider', color: '#d97706' },
  approved: { label: 'Validée', color: '#16a34a' },
  rejected: { label: 'Refusée', color: '#dc2626' },
};

export default function ResellerDetail() {
  const { id = '' } = useParams();
  const openLead = useOpenLead();
  const [editing, setEditing] = useState(false);
  const { data, isLoading, error } = useQuery({ queryKey: ['reseller', id], queryFn: () => api<Detail>(`/resellers/${id}`) });
  const r = data?.reseller;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" asChild aria-label="Retour aux revendeurs">
          <Link to="/resellers"><ArrowLeft /></Link>
        </Button>
        {r ? (
          <div className="min-w-0 flex-1">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
              {resellerName(r)} <Badge variant="outline">{CATEGORY_LABEL[categoryOfRow(r)]}</Badge> <StatusBadge statuses={data?.statuses ?? []} id={r.status} />
            </h1>
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {r.company && <span>{r.name}</span>}
              <a href={`tel:${r.phone_e164}`} className="inline-flex items-center gap-1 hover:text-foreground"><Phone className="size-3" />{formatPhone(r.phone_e164)}</a>
              {r.email && <span className="inline-flex items-center gap-1"><Mail className="size-3" />{r.email}</span>}
              {(r.city || r.address) && <span className="inline-flex items-center gap-1"><MapPin className="size-3" />{[r.address, r.city].filter(Boolean).join(', ')}</span>}
              {r.ice && <span>ICE {r.ice}</span>}
            </p>
          </div>
        ) : (
          <Skeleton className="h-10 w-48" />
        )}
        {r && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild><a href={`tel:${r.phone_e164}`}><Phone /> Appeler</a></Button>
            <WhatsAppButton phone={r.phone_e164} className="h-9 px-3 text-sm" />
            {r.lead_code && <Button variant="outline" onClick={() => openLead(r.lead_code)}><ExternalLink /> Fiche client</Button>}
            <Button variant="outline" onClick={() => setEditing(true)}><Pencil /> Modifier</Button>
          </div>
        )}
      </header>

      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}
      {isLoading && <Skeleton className="h-80" />}

      {data && r && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Tile label="Commandes" value={num(data.stats.orders)} sub={data.stats.open ? `${data.stats.open} en cours` : 'confirmées'} />
            <Tile label="Chiffre d'affaires" value={money(data.stats.revenue, { compact: true })} />
            <Tile label="Profit" value={money(data.stats.profit, { compact: true })} good />
            <Tile label="Panier moyen" value={money(data.stats.avg_order, { compact: true })} />
            <Tile label="Dalles" value={num(data.stats.tiles)} sub={`${num(data.stats.m2)} m²`} />
            <Tile
              label="Dernière commande"
              value={sinceLabel(data.stats.days_since_order)}
              sub={data.stats.last_order_at ? dateOnly(data.stats.last_order_at) : undefined}
              warn={r.status === 'active' && data.alert_days > 0 && data.stats.days_since_order !== null && data.stats.days_since_order >= data.alert_days}
            />
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">
            Profit = prix vendu + avance − prix Mafloor (livraison comprise), comme sur la feuille des commandes. Encaissé au total : {money(data.paid)}.
          </p>

          <div className="grid gap-3 lg:grid-cols-[1fr_20rem]">
            <Card>
              <CardHeader>
                <CardTitle>12 derniers mois</CardTitle>
                <CardDescription>Commandes confirmées</CardDescription>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={data.months}>
                    <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                    <XAxis dataKey="month" {...axis} tickFormatter={(m) => String(m).slice(5)} />
                    <YAxis {...axis} width={44} tickFormatter={(v) => money(Number(v), { compact: true })} />
                    <Tooltip {...tooltipStyle} formatter={(v) => money(Number(v))} />
                    <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="revenue" name="Chiffre d'affaires" fill="var(--series-2)" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="profit" name="Profit" fill="var(--series-1)" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <div className="flex flex-col gap-3">
              <Card>
                <CardHeader>
                  <CardTitle>Ses prix</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-1.5 text-sm">
                  <Price label="Dalle" v={r.price_tile} />
                  <Price label="Plinthe" v={r.price_plinthe} />
                  <Price label="Angle" v={r.price_angle} />
                  <p className="text-xs text-muted-foreground">{r.delivery_included ? 'Livraison incluse' : 'Livraison ajoutée au prix'}</p>
                </CardContent>
              </Card>
              <PortalCard r={r} />
            </div>
          </div>

          {data.orders.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Commandes envoyées depuis l'app</CardTitle>
                <CardDescription>À valider dans Commandes. Une fois validée, elle part dans la feuille des commandes.</CardDescription>
              </CardHeader>
              <CardContent className="divide-y p-0">
                {data.orders.map((o) => (
                  <Link key={o.id} to="/orders" className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-muted/60">
                    <span className="w-24 shrink-0 text-xs text-muted-foreground">{dateOnly(o.created_at)}</span>
                    <span className="flex-1">{num(o.tiles)} dalles{o.note ? <span className="text-xs text-muted-foreground"> · {o.note}</span> : null}</span>
                    <span className="tabular">{money(o.prix_final)}</span>
                    <Badge color={ORDER_STATUS[o.status]?.color}>{ORDER_STATUS[o.status]?.label ?? o.status}</Badge>
                  </Link>
                ))}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Historique des commandes</CardTitle>
              <CardDescription>Depuis la feuille des commandes (même numéro de téléphone)</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {data.deals.length === 0 ? (
                <p className="px-4 pb-4 text-sm text-muted-foreground">Aucune commande pour ce numéro.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[36rem] text-sm">
                    <thead className="text-xs text-muted-foreground">
                      <tr className="border-y bg-muted/40">
                        <th className="px-4 py-2 text-start font-medium">Date</th>
                        <th className="px-2 py-2 text-start font-medium">Commande</th>
                        <th className="px-2 py-2 text-end font-medium">Dalles</th>
                        <th className="px-2 py-2 text-end font-medium">Vendu</th>
                        <th className="px-2 py-2 text-end font-medium">Mafloor</th>
                        <th className="px-4 py-2 text-end font-medium">Profit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.deals.map((d) => (
                        <tr key={d.id} className="border-b last:border-0">
                          <td className="px-4 py-2 text-xs text-muted-foreground">{dateOnly(d.at)}</td>
                          <td className="px-2 py-2">
                            {d.title} {d.status === 'open' && <Badge variant="warning">en cours</Badge>}
                            {Object.keys(d.colors).length > 0 && (
                              <div className="text-[11px] text-muted-foreground">{Object.entries(d.colors).map(([c, q]) => `${c} ${q}`).join(' · ')}</div>
                            )}
                          </td>
                          <td className="tabular px-2 py-2 text-end">{num(d.tiles)}</td>
                          <td className="tabular px-2 py-2 text-end">{money(d.sold)}</td>
                          <td className="tabular px-2 py-2 text-end text-muted-foreground">{money(d.cost)}</td>
                          <td className={cn('tabular px-4 py-2 text-end font-medium', d.profit < 0 ? 'text-destructive' : 'text-emerald-600 dark:text-emerald-400')}>{money(d.profit)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {(r.note || (r.extra && Object.keys(r.extra).length > 0)) && (
            <Card>
              <CardHeader><CardTitle>Informations</CardTitle></CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm">
                {r.note && <p className="whitespace-pre-wrap">{r.note}</p>}
                {r.extra && Object.keys(r.extra).length > 0 && (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                    {Object.entries(r.extra).map(([k, v]) => (
                      <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>
                    ))}
                  </dl>
                )}
              </CardContent>
            </Card>
          )}
        </>
      )}

      {editing && r && data && <ResellerForm reseller={r} statuses={data.statuses} onClose={() => setEditing(false)} />}
    </div>
  );
}

function Price({ label, v }: { label: string; v: number }) {
  return (
    <div className="flex justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular font-medium">{v ? money(v) : <span className="text-xs font-normal text-muted-foreground">non défini</span>}</span>
    </div>
  );
}

/** Portal login for the reseller: email + password set by the admin. */
function PortalCard({ r }: { r: ResellerRow }) {
  const qc = useQueryClient();
  const [pwd, setPwd] = useState('');
  const save = useMutation({
    mutationFn: (body: { enabled: boolean; password?: string }) => api(`/resellers/${r.id}/portal`, { body }),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ['reseller', r.id] });
      qc.invalidateQueries({ queryKey: ['resellers'] });
      setPwd('');
      toast.success(v.enabled ? 'Accès au portail activé' : 'Accès au portail coupé');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><KeyRound className="size-4" /> Portail revendeur</CardTitle>
        <CardDescription>
          {r.portal ? <>Actif · connexion avec <b>{r.email}</b>{r.last_login_at ? ` · vu ${relative(r.last_login_at)}` : ' · jamais connecté'}</> : 'Il peut commander lui-même à ses prix, sur ce même site.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {!r.email ? (
          <p className="text-xs text-muted-foreground">Ajoutez d'abord son email (Modifier).</p>
        ) : (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ enabled: true, password: pwd }); }}>
            <Input type="text" autoComplete="new-password" minLength={8} placeholder={r.portal ? 'Nouveau mot de passe' : 'Mot de passe (8+)'} value={pwd} onChange={(e) => setPwd(e.target.value)} aria-label="Mot de passe du portail" />
            <Button type="submit" disabled={pwd.length < 8 || save.isPending}>{r.portal ? 'Changer' : 'Activer'}</Button>
          </form>
        )}
        {r.portal && <Button variant="ghost" size="sm" className="self-start text-destructive" onClick={() => save.mutate({ enabled: false })}>Couper l'accès</Button>}
        {r.portal && <p className="text-[11px] text-muted-foreground">Envoyez-lui l'adresse du site, son email et le mot de passe.</p>}
      </CardContent>
    </Card>
  );
}
