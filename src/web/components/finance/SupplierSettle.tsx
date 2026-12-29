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
  tiles: number; plinthes: number; angles: number; delivery: number; price: number; advance: number; ttc: boolean; returned: boolean; tva: number; cost: number; profit: number; ask: number;
  settlement: string | null; warning: string;
}
interface Settlement { id: string; deal_ids: string[]; orders: number; sold: number; cost: number; profit: number; note: string; cancelled: boolean; created_at: string }
interface SupplierData { costs: { tile: number; plinthe: number; angle: number; return_fee: number }; orders: SOrder[]; settlements: Settlement[] }

const n = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 2 });

/** Finance header: total profit to ask the supplier for (all unpaid orders, whatever the period). */
export function SupplierOwed({ onOpen }: { onOpen: () => void }) {
  const { data } = useQuery({ queryKey: ['supplier'], queryFn: () => api<SupplierData>('/finance/supplier') });
  if (!data) return null;
  const pending = data.orders.filter((o) => !o.settlement);
  const total = pending.reduce((a, o) => a + o.ask, 0);
  return (
    <button type="button" onClick={onOpen} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-start transition-colors hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/30">
      <div>
        <p className="text-xs text-emerald-800 dark:text-emerald-300">À demander à Mafloor (toutes les commandes non réglées, sans les avances déjà reçues)</p>
        <p className="tabular text-3xl font-semibold text-emerald-700 dark:text-emerald-400">{money(total)}</p>
      </div>
      <p className="text-sm text-emerald-900/80 dark:text-emerald-200/80">
        {pending.length} commande(s){pending[0] ? ` · à partir de ${pending[0].lead_name} (${dateOnly(pending[0].date)})` : ''}
      </p>
      <span className="ms-auto text-sm font-medium text-emerald-800 underline-offset-2 hover:underline dark:text-emerald-300">Voir le détail →</span>
    </button>
  );
}

/** Finance › Règlement Mafloor: what the supplier still owes us, order by order, and the settlements already done. */
export function SupplierSettle() {
  const qc = useQueryClient();
  const openLead = useOpenLead();
  const { data, isLoading } = useQuery({ queryKey: ['supplier'], queryFn: () => api<SupplierData>('/finance/supplier') });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);

  const pending = useMemo(() => (data?.orders ?? []).filter((o) => !o.settlement), [data]);
  const lastSettled = useMemo(() => [...(data?.orders ?? [])].reverse().find((o) => o.settlement), [data]);
  const picked = pending.filter((o) => sel.has(o.deal_id));
type Num = 'tiles' | 'plinthes' | 'angles' | 'delivery' | 'price' | 'cost' | 'advance' | 'tva' | 'profit' | 'ask';
  const sum = (l: SOrder[], k: Num) => Math.round(l.reduce((a, o) => a + (o.returned && k !== 'cost' && k !== 'profit' && k !== 'ask' ? 0 : o[k]), 0) * 100) / 100;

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
  // click = tick / untick one order; Shift + click = the whole range from the last clicked order
  const toggle = (i: number, shift: boolean) => {
    const id = pending[i].deal_id;
    setSel((s) => {
      const x = new Set(s);
      if (shift && anchor !== null) {
        const on = !s.has(id);
        for (let k = Math.min(anchor, i); k <= Math.max(anchor, i); k++) on ? x.add(pending[k].deal_id) : x.delete(pending[k].deal_id);
      } else x.has(id) ? x.delete(id) : x.add(id);
      return x;
    });
    setAnchor(i);
  };
  const allOn = pending.length > 0 && pending.every((o) => sel.has(o.deal_id));
  const upTo = (i: number) => setSel(new Set(pending.slice(0, i + 1).map((o) => o.deal_id)));
  const list = showAll ? data.orders : pending;
  const copy = () => {
    const l = picked.length ? picked : pending;
    const lines = l.map((o) => o.returned ? `${dateOnly(o.date)} ${o.lead_name}: RETOUR (Sapress) = -${n(o.cost)} MAD` : `${dateOnly(o.date)} ${o.lead_name}${o.title && o.title !== 'Commande' ? ` (${o.title})` : ''}: ${n(o.price)} - (${o.tiles}x${n(costs.tile)}${o.plinthes ? ` + ${o.plinthes}x${n(costs.plinthe)}` : ''}${o.angles ? ` + ${o.angles}x${n(costs.angle)}` : ''}${o.delivery ? ` + livr ${n(o.delivery)}` : ''})${o.advance ? ` + avance ${n(o.advance)}` : ''}${o.ttc ? ` - 20% TTC (${n(o.tva)})` : ''} = profit ${n(o.profit)}${o.advance ? `, moins avance reçue ${n(o.advance)}` : ''} => à payer ${n(o.ask)} MAD`);
    const tot = `TOTAL (${l.length} commandes): dalles ${n(sum(l, 'tiles'))}, plinthes ${n(sum(l, 'plinthes'))}, coins ${n(sum(l, 'angles'))}, livraison ${n(sum(l, 'delivery'))}, prix final ${n(sum(l, 'price'))}, avance ${n(sum(l, 'advance'))}${sum(l, 'tva') ? `, TVA -${n(sum(l, 'tva'))}` : ''} => profit ${n(sum(l, 'profit'))}, moins avances ${n(sum(l, 'advance'))} => A PAYER ${n(sum(l, 'ask'))} MAD`;
    navigator.clipboard.writeText([...lines, tot].join('\n'));
    toast.success('Détail copié');
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">À demander au fournisseur (sans les avances)</p>
          <p className="tabular mt-1 text-2xl font-semibold text-emerald-600">{money(sum(pending, 'ask'))}</p>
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
          <p className="mt-1 text-sm">Prix final − (dalles × {n(costs.tile)} + plinthes × {n(costs.plinthe)} + coins × {n(costs.angle)} + livraison) + avance, −20% si TTC = profit total. À demander = profit total − avance (déjà reçue). Retour : −{n(costs.return_fee)}</p>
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
          Pour les autres : cliquez sur les lignes (Maj + clic pour toute une plage, la case en haut pour tout), ou « jusqu'ici ». Un « Retour » compte −{n(data.costs.return_fee)} dh (Sapress).
        </p>
        <div className="overflow-x-auto">
          <table className="tabular w-full min-w-[900px] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="w-8">
                  <input type="checkbox" aria-label="Tout sélectionner" title="Tout sélectionner" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(pending.map((o) => o.deal_id)))} />
                </th>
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
                <th className="text-end font-medium" title="Prix final − coût + avance, −20% si TTC">Profit total</th>
                <th className="text-end font-medium" title="Profit total − avance (l’avance est déjà sur votre compte)">À demander</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((o) => {
                const i = pending.indexOf(o);
                return (
                  <tr
                    key={o.deal_id}
                    className={`border-t select-none ${o.settlement ? 'text-muted-foreground' : 'cursor-pointer hover:bg-muted/40'} ${sel.has(o.deal_id) ? 'bg-emerald-50 dark:bg-emerald-950/30' : ''}`}
                    onClick={(e) => { if (!o.settlement && !(e.target as HTMLElement).closest('button')) toggle(i, e.shiftKey); }}
                  >
                    <td className="py-1.5">
                      {o.settlement ? <span title={o.settlement === 'sheet' ? 'Réglé selon la feuille (ligne noire ou REF « régler »)' : 'Réglé dans l’app'}><Check className="size-4 text-emerald-600" aria-label="Réglé" /></span> : (
                        <input type="checkbox" aria-label={`Régler ${o.lead_name}`} checked={sel.has(o.deal_id)} onChange={() => {}} />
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
                    <td className={`text-end ${o.profit < 0 ? 'text-destructive' : 'text-muted-foreground'}`}>{n(o.profit)}</td>
                    <td className={`text-end font-semibold ${o.ask < 0 ? 'text-destructive' : ''}`}>{n(o.ask)}</td>
                    <td className="text-end">
                      {!o.settlement && (
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" title="Cocher ce client et tous ceux au-dessus" onClick={() => upTo(i)}>jusqu'ici</Button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!list.length && (
                <tr><td colSpan={14} className="py-6 text-center text-muted-foreground">Aucune commande à régler</td></tr>
              )}
            </tbody>
            <tfoot className="border-t-2 font-semibold">
              {(picked.length ? [['Sélection', picked], ['Total non réglé', pending]] as const : [['Total non réglé', pending]] as const).map(([label, l]) => (
                <tr key={label} className={label === 'Sélection' ? 'bg-emerald-50 dark:bg-emerald-950/30' : ''}>
                  <td />
                  <td colSpan={2} className="py-2">{label} <span className="font-normal text-muted-foreground">({l.length} commandes{l.some((o) => o.returned) ? `, dont ${l.filter((o) => o.returned).length} retour` : ''})</span></td>
                  <td className="text-end">{n(sum(l, 'tiles'))}</td>
                  <td className="text-end">{n(sum(l, 'plinthes'))}</td>
                  <td className="text-end">{n(sum(l, 'angles'))}</td>
                  <td className="text-end">{n(sum(l, 'delivery'))}</td>
                  <td className="text-end">{n(sum(l, 'price'))}</td>
                  <td className="text-end">{n(sum(l, 'cost'))}</td>
                  <td className="text-end">{n(sum(l, 'advance'))}</td>
                  <td className="text-end text-amber-700">{sum(l, 'tva') ? `−${n(sum(l, 'tva'))}` : ''}</td>
                  <td className="text-end text-muted-foreground">{n(sum(l, 'profit'))}</td>
                  <td className="text-end text-emerald-700">{n(sum(l, 'ask'))}</td>
                  <td />
                </tr>
              ))}
              <tr>
                <td />
                <td colSpan={13} className="pb-1 text-xs font-normal text-muted-foreground">
                  Les retours ne comptent pas dans les dalles, plinthes, livraison, prix ni avance (seulement −{n(costs.return_fee)} dh chacun). Coût = dalles × {n(costs.tile)} + plinthes × {n(costs.plinthe)} + coins × {n(costs.angle)} + livraison.
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="sticky bottom-0 mt-3 flex flex-wrap items-center gap-2 border-t bg-card pt-3">
          <p className="text-sm">
            <b>{picked.length}</b> sélectionnée(s) · À demander <b className="text-emerald-600">{money(sum(picked, 'ask'))}</b>
          </p>
          {picked.length > 0 && <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Tout décocher</Button>}
          <Input className="h-8 max-w-60" placeholder="Note (ex: payé en espèces)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="ms-auto flex gap-2">
            <Button size="sm" variant="outline" onClick={copy} disabled={!pending.length}><Copy /> Copier le détail</Button>
            <Button size="sm" disabled={!picked.length || settle.isPending} onClick={() => confirm(`Marquer ${picked.length} commande(s) comme réglées (${money(sum(picked, 'ask'))}) ?`) && settle.mutate()}>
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
                      {orders.map((o) => <li key={o.deal_id}>{dateOnly(o.date)} · {o.lead_name} · {n(o.ask)} MAD</li>)}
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
