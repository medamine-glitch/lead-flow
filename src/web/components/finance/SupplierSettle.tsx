import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronRight, Copy, Undo2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/misc';
import { useOpenLead } from '@/hooks/useLeads';
import { api, ApiError } from '@/lib/api';
import { dateOnly, money } from '@/lib/format';

interface SOrder {
  deal_id: string; lead_code: string; lead_name: string; title: string; date: string;
  tiles: number; plinthes: number; angles: number; delivery: number; price: number; advance: number; ttc: boolean; returned: boolean; tva: number; cost: number; profit: number;
  settlement: string | null; warning: string;
}
interface Settlement { id: string; deal_ids: string[]; orders: number; sold: number; cost: number; profit: number; note: string; cancelled: boolean; created_at: string }
interface SupplierData { costs: { tile: number; plinthe: number; angle: number; return_fee: number }; orders: SOrder[]; settlements: Settlement[] }

const n = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 2 });

/** Finance › Règlement Mafloor: what the supplier still owes us, order by order, and the settlements already done. */
export function SupplierSettle() {
  const qc = useQueryClient();
  const openLead = useOpenLead();
  const { data, isLoading } = useQuery({ queryKey: ['supplier'], queryFn: () => api<SupplierData>('/finance/supplier') });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const pending = useMemo(() => (data?.orders ?? []).filter((o) => !o.settlement), [data]);
  const lastSettled = useMemo(() => [...(data?.orders ?? [])].reverse().find((o) => o.settlement), [data]);
  const picked = pending.filter((o) => sel.has(o.deal_id));
  const sum = (l: SOrder[], k: 'price' | 'cost' | 'profit') => l.reduce((a, o) => a + o[k], 0);

  const done = () => {
    qc.invalidateQueries({ queryKey: ['supplier'] });
    setSel(new Set());
    setNote('');
  };
  const settle = useMutation({
    mutationFn: () => api('/finance/supplier/settle', { body: { deal_ids: picked.map((o) => o.deal_id), note } }),
    onSuccess: () => { toast.success(`${picked.length} commande(s) marquées réglées`); done(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Erreur'),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api(`/finance/supplier/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => { toast.success('Règlement annulé'); done(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Erreur'),
  });

  if (isLoading || !data) return <Skeleton className="h-64" />;
  const { costs } = data;
  const toggle = (id: string) => setSel((s) => { const x = new Set(s); x.has(id) ? x.delete(id) : x.add(id); return x; });
  const upTo = (i: number) => setSel(new Set(pending.slice(0, i + 1).map((o) => o.deal_id)));
  const list = showAll ? data.orders : pending;
  const copy = () => {
    const l = picked.length ? picked : pending;
    const lines = l.map((o) => o.returned ? `${dateOnly(o.date)} ${o.lead_name}: RETOUR (Sapress) = -${n(o.cost)} MAD` : `${dateOnly(o.date)} ${o.lead_name}${o.title && o.title !== 'Commande' ? ` (${o.title})` : ''}: ${n(o.price)} - (${o.tiles}x${n(costs.tile)}${o.plinthes ? ` + ${o.plinthes}x${n(costs.plinthe)}` : ''}${o.angles ? ` + ${o.angles}x${n(costs.angle)}` : ''}${o.delivery ? ` + livr ${n(o.delivery)}` : ''})${o.advance ? ` + avance ${n(o.advance)}` : ''}${o.ttc ? ` - 20% TTC (${n(o.tva)})` : ''} = ${n(o.profit)} MAD`);
    navigator.clipboard.writeText([...lines, `TOTAL: ${n(sum(l, 'profit'))} MAD (${l.length} commandes)`].join('\n'));
    toast.success('Détail copié');
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">À réclamer au fournisseur</p>
          <p className="tabular mt-1 text-2xl font-semibold text-emerald-600">{money(sum(pending, 'profit'))}</p>
          <p className="text-xs text-muted-foreground">{pending.length} commande(s) non réglée(s)</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Commencer à partir de</p>
          <p className="mt-1 truncate font-semibold">{pending[0] ? pending[0].lead_name : 'Tout est réglé'}</p>
          <p className="text-xs text-muted-foreground">{pending[0] ? dateOnly(pending[0].date) : ''}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Dernier client réglé</p>
          <p className="mt-1 truncate font-semibold">{lastSettled ? lastSettled.lead_name : 'Aucun'}</p>
          <p className="text-xs text-muted-foreground">{lastSettled ? dateOnly(lastSettled.date) : ''}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Formule (Finance › Produits pour changer)</p>
          <p className="mt-1 text-sm">Prix final − (dalles × {n(costs.tile)} + plinthes × {n(costs.plinthe)} + coins × {n(costs.angle)} + livraison) + avance, −20% si TTC. Retour : −{n(costs.return_fee)}</p>
        </Card>
      </div>

      <Card className="p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium">{showAll ? 'Toutes les commandes confirmées' : 'Commandes non réglées'} (plus anciennes en haut)</p>
          <label className="ms-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Afficher aussi les réglées
          </label>
        </div>
        <p className="mb-2 text-xs text-muted-foreground">
          Déjà réglées automatiquement : les commandes au-dessus de la dernière ligne noire de la feuille et celles avec REF « Régler ».
          Pour les autres, cochez-les ou cliquez « jusqu'ici ». Un « Retour » compte −{n(data.costs.return_fee)} dh (Sapress).
        </p>
        <div className="overflow-x-auto">
          <table className="tabular w-full min-w-[900px] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="w-8" />
                <th className="py-1.5 text-start font-medium">Date</th>
                <th className="text-start font-medium">Client</th>
                <th className="text-end font-medium">Dalles</th>
                <th className="text-end font-medium">Plinthes</th>
                <th className="text-end font-medium">Coins</th>
                <th className="text-end font-medium">Livraison</th>
                <th className="text-end font-medium">Prix final</th>
                <th className="text-end font-medium">Coût</th>
                <th className="text-end font-medium">Avance</th>
                <th className="text-end font-medium">TTC −20%</th>
                <th className="text-end font-medium">Profit</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((o) => {
                const i = pending.indexOf(o);
                return (
                  <tr key={o.deal_id} className={`border-t ${o.settlement ? 'text-muted-foreground' : ''} ${sel.has(o.deal_id) ? 'bg-emerald-50 dark:bg-emerald-950/30' : ''}`}>
                    <td className="py-1.5">
                      {o.settlement ? <span title={o.settlement === 'sheet' ? 'Réglé selon la feuille (ligne noire ou REF « régler »)' : 'Réglé dans l’app'}><Check className="size-4 text-emerald-600" aria-label="Réglé" /></span> : (
                        <input type="checkbox" aria-label={`Régler ${o.lead_name}`} checked={sel.has(o.deal_id)} onChange={() => toggle(o.deal_id)} />
                      )}
                    </td>
                    <td className="whitespace-nowrap">{dateOnly(o.date)}</td>
                    <td>
                      <button className="text-start font-medium hover:underline" onClick={() => openLead(o.lead_code)}>{o.lead_name || '—'}</button>
                      {o.title && o.title !== 'Commande' && <span className="ms-1 text-xs text-muted-foreground">{o.title.replace(/^Commande /, '')}</span>}
                      {o.warning && <Badge variant="secondary" className="ms-1 text-amber-700">{o.warning}</Badge>}
                    </td>
                    <td className="text-end">{o.tiles || ''}</td>
                    <td className="text-end">{o.plinthes || ''}</td>
                    <td className="text-end">{o.angles || ''}</td>
                    <td className="text-end">{o.delivery ? n(o.delivery) : ''}</td>
                    <td className="text-end">{n(o.price)}</td>
                    <td className="text-end">{n(o.cost)}</td>
                    <td className="text-end">{o.advance ? n(o.advance) : ''}</td>
                    <td className="text-end text-amber-700">{o.ttc ? `−${n(o.tva)}` : ''}</td>
                    <td className={`text-end font-semibold ${o.profit < 0 ? 'text-destructive' : ''}`}>{n(o.profit)}</td>
                    <td className="text-end">
                      {!o.settlement && (
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" title="Cocher ce client et tous ceux au-dessus" onClick={() => upTo(i)}>jusqu'ici</Button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!list.length && (
                <tr><td colSpan={13} className="py-6 text-center text-muted-foreground">Aucune commande à régler</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="sticky bottom-0 mt-3 flex flex-wrap items-center gap-2 border-t bg-card pt-3">
          <p className="text-sm">
            <b>{picked.length}</b> sélectionnée(s) · Profit <b className="text-emerald-600">{money(sum(picked, 'profit'))}</b>
          </p>
          {picked.length > 0 && <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Tout décocher</Button>}
          <Input className="h-8 max-w-60" placeholder="Note (ex: payé en espèces)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="ms-auto flex gap-2">
            <Button size="sm" variant="outline" onClick={copy} disabled={!pending.length}><Copy /> Copier le détail</Button>
            <Button size="sm" disabled={!picked.length || settle.isPending} onClick={() => confirm(`Marquer ${picked.length} commande(s) comme réglées (${money(sum(picked, 'profit'))}) ?`) && settle.mutate()}>
              <Check /> Marquer réglé
            </Button>
          </div>
        </div>
      </Card>

      {data.settlements.length > 0 && (
        <Card className="p-3">
          <p className="mb-2 text-sm font-medium">Règlements</p>
          <div className="flex flex-col">
            {data.settlements.map((s) => {
              const orders = data.orders.filter((o) => s.deal_ids.includes(o.deal_id));
              return (
                <div key={s.id} className="border-t py-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <button className="flex items-center gap-1" onClick={() => setOpen(open === s.id ? null : s.id)}>
                      {open === s.id ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                      <span className="font-medium">{dateOnly(s.created_at)}</span>
                    </button>
                    <span>{s.orders} commande(s)</span>
                    <span className={s.cancelled ? 'line-through text-muted-foreground' : 'font-semibold text-emerald-600'}>{money(s.profit)}</span>
                    {s.note && <span className="text-muted-foreground">· {s.note}</span>}
                    {s.cancelled ? <Badge variant="secondary">annulé</Badge> : (
                      <Button size="icon-sm" variant="ghost" className="ms-auto" title="Annuler ce règlement (les commandes redeviennent à régler)" aria-label="Annuler le règlement" onClick={() => confirm('Annuler ce règlement ?') && cancel.mutate(s.id)}>
                        <Undo2 />
                      </Button>
                    )}
                  </div>
                  {open === s.id && (
                    <ul className="ms-6 mt-1 text-xs text-muted-foreground">
                      {orders.map((o) => <li key={o.deal_id}>{dateOnly(o.date)} · {o.lead_name} · {n(o.profit)} MAD</li>)}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
