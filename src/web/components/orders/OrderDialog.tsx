import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, LayoutGrid } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { deliveryFor, isCasablanca, mafloorPrice, poseFor, ORDER_STATUSES, PAY_MODES, TILE_COLORS, tilesOf } from '@shared/orders';
import type { ProductCosts } from '@shared/products';
import type { RowOf } from '@shared/tabs';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { useBoot } from '@/hooks/useBoot';
import { api, ApiError } from '@/lib/api';
import { money, todayKey } from '@/lib/format';
import { CalculatorDialog } from './Calculator';
import { TILE_HEX } from './Maquette';

export type Order = RowOf<'orders'> & { created_by_name?: string };
type Color = (typeof TILE_COLORS)[number];

const DOT: Record<Color, string> = TILE_HEX;
const num = (s: string) => Number(String(s).replace(',', '.')) || 0;
const str = (v: number) => (v ? String(v) : '');

/** New order (from a client's card) or edit of a pending order. The order waits for an admin's approval. */
export function OrderDialog({ lead, order, onClose }: { lead?: { code: string; full_name: string; phone_e164: string; city: string }; order?: Order; onClose: () => void }) {
  const qc = useQueryClient();
  const { isAdmin } = useBoot();
  const config = useQuery({ queryKey: ['orders', 'config'], queryFn: () => api<{ costs: ProductCosts }>('/orders/config') });
  const costs = config.data?.costs;
  const init = (order?.colors ?? {}) as Record<string, number>;
  const [colors, setColors] = useState<Record<Color, string>>(() => Object.fromEntries(TILE_COLORS.map((c) => [c, str(init[c] ?? 0)])) as Record<Color, string>);
  const [f, setF] = useState({
    order_status: order?.order_status ?? 'Confirmer',
    date: order?.date ?? todayKey(),
    full_name: order?.full_name ?? lead?.full_name ?? '',
    phone: order?.phone ?? lead?.phone_e164 ?? '',
    city: order?.city ?? lead?.city ?? '',
    address: order?.address ?? '',
    plinthes: str(order?.plinthes ?? 0),
    angles: str(order?.angles ?? 0),
    prix_final: str(order?.prix_final ?? 0),
    avance: str(order?.avance ?? 0),
    tva: str(order?.tva ?? 0),
    pay_mode: order?.pay_mode ?? 'Espèces',
    ref: order?.ref ?? '',
    note: order?.note ?? '',
  });
  const [mafloorManual, setMafloorManual] = useState(order ? String(order.mafloor) : '');
  const [deliveryManual, setDeliveryManual] = useState(order ? String(order.delivery) : '');
  const [pose, setPose] = useState(order?.pose ?? false);
  const [posePriceManual, setPosePriceManual] = useState(order?.pose ? String(order.pose_price) : '');
  const [calcFor, setCalcFor] = useState<Color | null>(null);
  const [maquette, setMaquette] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const tiles = tilesOf(Object.fromEntries(TILE_COLORS.map((c) => [c, num(colors[c])])));
  const boxes = costs ? deliveryFor(tiles, costs) : { boxes: 0, price: 0 };
  const casa = isCasablanca(f.city);
  const delivery = deliveryManual !== '' ? num(deliveryManual) : casa ? 0 : boxes.price;
  const auto = costs ? mafloorPrice({ tiles, plinthes: num(f.plinthes), angles: num(f.angles), delivery }, costs) : null;
  const mafloor = mafloorManual !== '' ? num(mafloorManual) : auto?.total ?? 0;
  const poseAuto = costs ? poseFor(tiles, costs) : { m2: 0, price: 0, cost: 0 };
  const posePrice = pose ? (posePriceManual !== '' ? num(posePriceManual) : poseAuto.price) : 0;
  const poseCost = posePrice; // pose is passed through: the client pays it, the team gets all of it
  const sold = num(f.prix_final) + posePrice + num(f.avance);
  const profit = sold - mafloor - poseCost - num(f.tva);
  const m2 = costs ? tiles / (costs.tiles_per_m2 || 6.25) : 0;

  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...f,
        lead_code: order?.lead_code ?? lead!.code,
        colors: Object.fromEntries(TILE_COLORS.map((c) => [c, Math.round(num(colors[c]))])),
        plinthes: Math.round(num(f.plinthes)),
        angles: Math.round(num(f.angles)),
        delivery,
        prix_final: num(f.prix_final),
        avance: num(f.avance),
        tva: num(f.tva),
        mafloor,
        pose,
        pose_price: posePrice,
        pose_cost: poseCost,
      };
      return order ? api(`/orders/${order.id}`, { method: 'PATCH', body }) : api('/orders', { body });
    },
    onSuccess: () => {
      toast.success(order ? 'Commande modifiée' : 'Commande envoyée pour validation');
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['goals'] });
      qc.invalidateQueries({ queryKey: ['lead'] });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{order ? 'Modifier la commande' : 'Nouvelle commande'}</DialogTitle>
        </DialogHeader>
        <form className="flex flex-col gap-4 text-sm" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="Client"><Input required value={f.full_name} onChange={set('full_name')} /></Field>
            <Field label="Téléphone"><Input value={f.phone} onChange={set('phone')} /></Field>
            <Field label="Ville"><Input value={f.city} onChange={set('city')} /></Field>
            <Field label="Adresse" className="col-span-2"><Input value={f.address} onChange={set('address')} /></Field>
            <Field label="Date"><Input type="date" required value={f.date} onChange={set('date')} /></Field>
          </section>

          <section>
            <div className="mb-2 flex items-center gap-2">
              <p className="font-medium">Dalles par couleur</p>
              <Button type="button" size="sm" variant="outline" className="ms-auto" onClick={() => setMaquette(true)}>
                <LayoutGrid /> Maquette
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {TILE_COLORS.map((c) => (
                <div key={c} className="flex flex-col gap-1">
                  <Label htmlFor={`oc-${c}`} className="flex items-center gap-1.5">
                    <span className="inline-block size-3 rounded-full border" style={{ background: DOT[c] }} /> {c}
                  </Label>
                  <div className="flex gap-1">
                    <Input id={`oc-${c}`} inputMode="numeric" value={colors[c]} onChange={(e) => setColors({ ...colors, [c]: e.target.value.replace(/[^\d]/g, '') })} />
                    <Button type="button" size="icon-sm" variant="ghost" className="h-10 shrink-0" title="Calculer depuis la surface" aria-label={`Calculer ${c}`} onClick={() => setCalcFor(c)}>
                      <Calculator />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            <p className="tabular mt-2 text-muted-foreground">
              Total: <b className="text-foreground">{tiles} dalles</b> = {m2.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} m²
            </p>
          </section>

          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="Plinthes (Q bande)"><Input inputMode="numeric" value={f.plinthes} onChange={set('plinthes')} /></Field>
            <Field label="Angles (Q par coin)"><Input inputMode="numeric" value={f.angles} onChange={set('angles')} /></Field>
            <Field label={casa ? 'Livraison Casablanca (dh, variable)' : `Livraison: ${boxes.boxes} carton${boxes.boxes > 1 ? 's' : ''} (dh)`}>
              <Input inputMode="decimal" placeholder={casa ? 'à saisir ou vide' : ''} value={deliveryManual !== '' ? deliveryManual : casa ? '' : String(boxes.price || '')} onChange={(e) => setDeliveryManual(e.target.value)} />
            </Field>
          </section>

          <section className="rounded-xl border p-3">
            <label className="flex items-center gap-2 font-medium">
              <input type="checkbox" className="size-4" checked={pose} onChange={(e) => setPose(e.target.checked)} />
              Pose par notre équipe
            </label>
            {pose && (
              <div className="mt-2 grid grid-cols-2 gap-3">
                <Field label={`Pose (${poseAuto.m2.toLocaleString('fr-FR')} m² × ${money(costs?.pose_price_m2 ?? 15)})`}>
                  <Input inputMode="decimal" value={posePriceManual !== '' ? posePriceManual : String(poseAuto.price || '')} onChange={(e) => setPosePriceManual(e.target.value)} />
                </Field>
                <p className="self-end text-xs text-muted-foreground">Payée par le client, versée à l'équipe (pas de profit). Dans la feuille: ajoutée au PRIX FINAL et au MAFLOOR PRIX.</p>
              </div>
            )}
          </section>

          <section className="rounded-xl bg-muted/60 p-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="Mafloor prix (calculé)">
                <Input inputMode="decimal" value={mafloorManual !== '' ? mafloorManual : String(auto?.total ?? '')} onChange={(e) => setMafloorManual(e.target.value)} />
              </Field>
              <Field label="Prix final (vendu)"><Input inputMode="decimal" required value={f.prix_final} onChange={set('prix_final')} /></Field>
              <Field label="Avance"><Input inputMode="decimal" value={f.avance} onChange={set('avance')} /></Field>
              <Field label="TVA (dh)"><Input inputMode="decimal" value={f.tva} onChange={set('tva')} /></Field>
              <Field label="Paiement">
                <Select value={f.pay_mode} onChange={set('pay_mode')}>{PAY_MODES.map((p) => <option key={p}>{p}</option>)}</Select>
              </Field>
              <Field label="Statut">
                <Select value={f.order_status} onChange={set('order_status')}>{ORDER_STATUSES.map((s) => <option key={s}>{s}</option>)}</Select>
              </Field>
            </div>
            {auto && (
              <p className="tabular mt-2 text-xs text-muted-foreground">
                Mafloor = dalles {money(tiles * (costs?.tile ?? 0))} + plinthes {money(num(f.plinthes) * (costs?.plinthe ?? 0))} + angles {money(num(f.angles) * (costs?.angle ?? 0))} + livraison {money(delivery)} {casa ? '(Casablanca: prix variable)' : `(${boxes.boxes} × ${money(costs?.box_price ?? 35)})`}
                {(mafloorManual !== '' || deliveryManual !== '') && (
                  <button type="button" className="ms-2 underline" onClick={() => { setMafloorManual(''); setDeliveryManual(''); }}>recalculer</button>
                )}
              </p>
            )}
            {isAdmin && (
              <p className="tabular mt-1 font-medium">
                Profit: <span className={profit < 0 ? 'text-destructive' : 'text-emerald-600'}>{money(profit)}</span>
                <span className="ms-2 text-xs font-normal text-muted-foreground">(prix final + avance − mafloor − TVA)</span>
              </p>
            )}
          </section>

          <section className="grid grid-cols-2 gap-3">
            <Field label="REF (optionnel)"><Input value={f.ref} onChange={set('ref')} /></Field>
            <Field label="Note (optionnel)"><Textarea rows={1} value={f.note} onChange={set('note')} /></Field>
          </section>

          <p className="text-xs text-muted-foreground">
            La commande est enregistrée « à valider ». Elle sera ajoutée à la feuille des commandes seulement après validation par un admin.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Annuler</Button>
            <Button type="submit" disabled={save.isPending || !costs || (!tiles && !num(f.plinthes) && !num(f.angles))}>
              {order ? 'Enregistrer' : 'Envoyer pour validation'}
            </Button>
          </div>
        </form>
        <CalculatorDialog
          open={!!calcFor}
          onClose={() => setCalcFor(null)}
          tilesPerM2={costs?.tiles_per_m2}
          onUse={(t) => calcFor && setColors({ ...colors, [calcFor]: String(t) })}
        />
        <CalculatorDialog
          open={maquette}
          onClose={() => setMaquette(false)}
          tilesPerM2={costs?.tiles_per_m2}
          initialTab="maquette"
          onUseColors={(c) => setColors(Object.fromEntries(TILE_COLORS.map((k) => [k, str(c[k] ?? 0)])) as Record<Color, string>)}
        />
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={`flex flex-col gap-1 ${className ?? ''}`}>
      <Label>{label}</Label>
      {children}
    </div>
  );
}
