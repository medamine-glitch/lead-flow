import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, FileText } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import type { ProductCosts } from '@shared/products';
import { DEFAULT_QUOTE, type QuoteSettings } from '@shared/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Textarea } from '@/components/ui/input';
import { api, ApiError } from '@/lib/api';
import { todayKey } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CalculatorDialog } from './Calculator';
import { amount, buildQuotePdf, quoteTotals, shareOrDownload, type QuoteLine } from './quotePdf';

export interface QuoteLead {
  code: string;
  full_name: string;
  phone_e164: string;
  city: string;
}

interface Config {
  costs: ProductCosts;
  quote: QuoteSettings;
  nextQuote: number;
}

const num = (s: string) => Number(String(s).replace(',', '.').replace(/\s/g, '')) || 0;
const str = (v: number | undefined) => (v ? String(v) : '');

/** Yes / No choice that starts empty: the agent has to pick one before the quote can be made. */
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T | null; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <Label className={cn(value === null && 'text-amber-700 dark:text-amber-400')}>{label}{value === null && ' *'}</Label>
      <div className="grid grid-cols-2 gap-1 rounded-xl border p-1">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={cn('rounded-lg px-2 py-2 text-sm font-medium transition-colors', value === o.value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Quote (devis) for a client: tiles (per tile or per m²), plinthes, angles, delivery and installation, HT or TTC.
 * HT/TTC, delivery and installation must be chosen before the PDF can be made. The quote gets the next number
 * (N-YEAR) and a note is written on the client's card.
 */
export function QuoteDialog({ lead, tiles: initialTiles, onClose }: { lead?: QuoteLead; tiles?: number; onClose: () => void }) {
  const qc = useQueryClient();
  const config = useQuery({ queryKey: ['orders', 'config'], queryFn: () => api<Config>('/orders/config') });
  const q = { ...DEFAULT_QUOTE, ...config.data?.quote };
  const perM2 = config.data?.costs.tiles_per_m2 || 6.25;

  const [client, setClient] = useState({ name: lead?.full_name ?? '', phone: lead?.phone_e164 ?? '', city: lead?.city ?? '', address: '' });
  const [tiles, setTiles] = useState(str(initialTiles));
  const [unit, setUnit] = useState<'dalle' | 'm2'>('dalle');
  const [price, setPrice] = useState<string | null>(null); // null = default price from settings
  const [plinthes, setPlinthes] = useState('');
  const [plinthePrice, setPlinthePrice] = useState<string | null>(null);
  const [angles, setAngles] = useState('');
  const [anglePrice, setAnglePrice] = useState<string | null>(null);
  const [mode, setMode] = useState<'HT' | 'TTC' | null>(null);
  const [delivery, setDelivery] = useState<'yes' | 'no' | null>(null);
  const [deliveryPrice, setDeliveryPrice] = useState<string | null>(null);
  const [pose, setPose] = useState<'yes' | 'no' | null>(null);
  const [posePrice, setPosePrice] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [calc, setCalc] = useState(false);

  const nTiles = Math.round(num(tiles));
  const m2 = Math.round((nTiles / perM2) * 100) / 100;
  const tilePrice = price ?? str(unit === 'dalle' ? q.price_tile : q.price_m2);
  const pPrice = plinthePrice ?? str(q.price_plinthe);
  const aPrice = anglePrice ?? str(q.price_angle);
  const dPrice = deliveryPrice ?? str(q.delivery_price);
  const poPrice = posePrice ?? str(q.pose_price_m2);

  const lines: QuoteLine[] = [];
  if (nTiles > 0) {
    const desc = `${q.product_desc || 'Dalle clipsable PVC'}${unit === 'dalle' ? `\nSoit ${amount(m2, Number.isInteger(m2) ? 0 : 2)} m²` : `\nSoit ${nTiles} dalles`}`;
    lines.push(unit === 'dalle' ? { desc, qty: nTiles, unit: 'Dalle', price: num(tilePrice) } : { desc, qty: m2, unit: 'm²', price: num(tilePrice) });
  }
  if (num(plinthes) > 0) lines.push({ desc: 'Plinthes', qty: Math.round(num(plinthes)), unit: 'U', price: num(pPrice) });
  if (num(angles) > 0) lines.push({ desc: 'Angles', qty: Math.round(num(angles)), unit: 'U', price: num(aPrice) });
  if (pose === 'yes' && m2 > 0) lines.push({ desc: 'Installation (pose)', qty: m2, unit: 'm²', price: num(poPrice) });
  if (delivery === 'yes') lines.push({ desc: 'Frais de Livraison', qty: 1, unit: 'U', price: num(dPrice) });
  const tvaRate = q.tva_rate ?? 20;
  const totals = quoteTotals(lines, mode ?? 'HT', tvaRate);

  const missing = [
    !client.name.trim() && 'le nom du client',
    !lines.length && 'les dalles',
    mode === null && 'HT ou TTC',
    delivery === null && 'livraison oui/non',
    pose === null && 'installation oui/non',
    lines.some((l) => !l.price) && 'un prix',
  ].filter(Boolean) as string[];

  const make = useMutation({
    mutationFn: async () => {
      const summary = [nTiles && `${nTiles} dalles`, pose === 'yes' && 'avec pose', delivery === 'yes' && 'avec livraison'].filter(Boolean).join(', ');
      const res = await api<{ number: string }>('/orders/quote', { body: { lead_code: lead?.code ?? '', client: client.name, total: totals.toPay, mode, summary } });
      const blob = await buildQuotePdf({ number: res.number, date: todayKey(), client, lines, mode: mode!, tvaRate, note, company: q });
      const safe = client.name.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '');
      return { number: res.number, how: await shareOrDownload(blob, `Devis-${res.number}-${safe || 'client'}.pdf`) };
    },
    onSuccess: ({ number, how }) => {
      toast.success(`Devis N° ${number} ${how === 'shared' ? 'prêt à envoyer' : 'téléchargé'}`);
      qc.invalidateQueries({ queryKey: ['orders', 'config'] });
      if (lead) qc.invalidateQueries({ queryKey: ['lead', lead.code] });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : `Échec: ${(e as Error).message}`),
  });

  const setC = (k: keyof typeof client) => (e: { target: { value: string } }) => setClient({ ...client, [k]: e.target.value });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="size-5" /> Nouveau devis {config.data && <span className="text-sm font-normal text-muted-foreground">N° {config.data.nextQuote}</span>}
          </DialogTitle>
        </DialogHeader>
        <form className="flex flex-col gap-4 text-sm" onSubmit={(e) => { e.preventDefault(); if (!missing.length) make.mutate(); }}>
          <section className="grid grid-cols-2 gap-3">
            <F label="Client"><Input value={client.name} onChange={setC('name')} /></F>
            <F label="Téléphone"><Input value={client.phone} onChange={setC('phone')} /></F>
            <F label="Ville"><Input value={client.city} onChange={setC('city')} /></F>
            <F label="Adresse (optionnel)"><Input value={client.address} onChange={setC('address')} /></F>
          </section>

          <section className="rounded-xl border p-3">
            <div className="grid grid-cols-2 gap-3">
              <F label="Nombre de dalles">
                <div className="flex gap-1">
                  <Input inputMode="numeric" value={tiles} onChange={(e) => setTiles(e.target.value.replace(/[^\d]/g, ''))} />
                  <Button type="button" size="icon-sm" variant="ghost" className="h-10 shrink-0" aria-label="Calculer depuis la surface" title="Calculer depuis la surface" onClick={() => setCalc(true)}>
                    <Calculator />
                  </Button>
                </div>
              </F>
              <Choice label="Prix" value={unit} options={[{ value: 'dalle', label: 'par dalle' }, { value: 'm2', label: 'par m²' }]} onChange={(v) => { setUnit(v); setPrice(null); }} />
              <F label={`Prix HT ${unit === 'dalle' ? 'par dalle' : 'par m²'} (MAD)`}><Input inputMode="decimal" value={tilePrice} onChange={(e) => setPrice(e.target.value)} /></F>
              <p className="tabular self-end pb-2 text-muted-foreground">{nTiles ? `${nTiles} dalles = ${amount(m2)} m²` : ''}</p>
              <F label="Plinthes (optionnel)"><Input inputMode="numeric" value={plinthes} onChange={(e) => setPlinthes(e.target.value)} /></F>
              {num(plinthes) > 0 ? <F label="Prix HT / plinthe"><Input inputMode="decimal" value={pPrice} onChange={(e) => setPlinthePrice(e.target.value)} /></F> : <span />}
              <F label="Angles (optionnel)"><Input inputMode="numeric" value={angles} onChange={(e) => setAngles(e.target.value)} /></F>
              {num(angles) > 0 ? <F label="Prix HT / angle"><Input inputMode="decimal" value={aPrice} onChange={(e) => setAnglePrice(e.target.value)} /></F> : <span />}
            </div>
          </section>

          <section className="grid gap-3 rounded-xl bg-muted/60 p-3 sm:grid-cols-3">
            <Choice label="Prix" value={mode} options={[{ value: 'HT', label: 'HT' }, { value: 'TTC', label: `TTC (+${tvaRate}%)` }]} onChange={setMode} />
            <div className="flex flex-col gap-2">
              <Choice label="Livraison" value={delivery} options={[{ value: 'yes', label: 'Oui' }, { value: 'no', label: 'Non' }]} onChange={setDelivery} />
              {delivery === 'yes' && <Input aria-label="Prix livraison HT" inputMode="decimal" placeholder="Prix HT" value={dPrice} onChange={(e) => setDeliveryPrice(e.target.value)} />}
            </div>
            <div className="flex flex-col gap-2">
              <Choice label="Installation" value={pose} options={[{ value: 'yes', label: 'Oui' }, { value: 'no', label: 'Non' }]} onChange={setPose} />
              {pose === 'yes' && <Input aria-label="Prix pose HT par m²" inputMode="decimal" placeholder="Prix HT / m²" value={poPrice} onChange={(e) => setPosePrice(e.target.value)} />}
            </div>
          </section>

          <F label="Note sur le devis (optionnel)"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex: valable 15 jours, avance 30% à la commande" /></F>

          <section className="tabular rounded-xl border p-3">
            {lines.map((l, i) => (
              <p key={i} className="flex justify-between gap-2 text-muted-foreground">
                <span className="truncate">{l.desc.split('\n')[0]} · {amount(l.qty, Number.isInteger(l.qty) ? 0 : 2)} {l.unit} × {amount(l.price)}</span>
                <span className="whitespace-nowrap">{amount(l.qty * l.price)}</span>
              </p>
            ))}
            <p className="mt-1 flex justify-between border-t pt-1"><span>Total HT</span><span>{amount(totals.ht)} MAD</span></p>
            {mode === 'TTC' && <p className="flex justify-between"><span>TVA {tvaRate}%</span><span>{amount(totals.tva)} MAD</span></p>}
            <p className="flex justify-between text-base font-semibold"><span>Total à payer {mode ?? ''}</span><span>{amount(totals.toPay)} MAD</span></p>
          </section>

          {missing.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-400">À choisir avant de générer: {missing.join(', ')}.</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Annuler</Button>
            <Button type="submit" disabled={!!missing.length || make.isPending || !config.data}>
              <FileText /> {make.isPending ? 'Création…' : 'Générer le devis (PDF)'}
            </Button>
          </div>
        </form>
        <CalculatorDialog open={calc} onClose={() => setCalc(false)} tilesPerM2={perM2} onUse={(t) => setTiles(String(t))} />
      </DialogContent>
    </Dialog>
  );
}

function F({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
