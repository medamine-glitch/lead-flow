import { Calculator as CalcIcon, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { area, tilesFor } from '@shared/orders';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';

const n = (s: string) => Number(String(s).replace(',', '.')) || 0;
const fmt = (v: number, d = 2) => v.toLocaleString('fr-FR', { maximumFractionDigits: d });

/**
 * Surface calculator for calls: rooms in metres -> m² -> tiles (40×40 cm = 6.25 per m²), always rounded UP
 * because half tiles are not sold. Optional selling price per m² for a quick quote.
 */
export function TileCalculator({ tilesPerM2 = 6.25, onUse }: { tilesPerM2?: number; onUse?: (tiles: number) => void }) {
  const [rooms, setRooms] = useState([{ l: '', w: '' }]);
  const [m2Direct, setM2Direct] = useState('');
  const [pricePerM2, setPricePerM2] = useState('');
  const roomsM2 = rooms.reduce((a, r) => a + area(n(r.l), n(r.w)), 0);
  const m2 = Math.round((roomsM2 + n(m2Direct)) * 10000) / 10000;
  const tiles = tilesFor(m2, { tiles_per_m2: tilesPerM2 });
  const sold = Math.round(tiles / tilesPerM2 * 100) / 100;
  const quote = n(pricePerM2) * sold;
  const perimeter = rooms.reduce((a, r) => a + (n(r.l) && n(r.w) ? 2 * (n(r.l) + n(r.w)) : 0), 0);

  return (
    <div className="flex flex-col gap-3 text-sm">
      {rooms.map((r, i) => (
        <div key={i} className="flex items-end gap-2">
          <div className="flex flex-1 flex-col gap-1">
            <Label htmlFor={`calc-l-${i}`}>Longueur (m){rooms.length > 1 ? ` · pièce ${i + 1}` : ''}</Label>
            <Input id={`calc-l-${i}`} inputMode="decimal" placeholder="8" value={r.l} onChange={(e) => setRooms(rooms.map((x, j) => (j === i ? { ...x, l: e.target.value } : x)))} autoFocus={i === 0} />
          </div>
          <span className="pb-2 text-muted-foreground">×</span>
          <div className="flex flex-1 flex-col gap-1">
            <Label htmlFor={`calc-w-${i}`}>Largeur (m)</Label>
            <Input id={`calc-w-${i}`} inputMode="decimal" placeholder="6" value={r.w} onChange={(e) => setRooms(rooms.map((x, j) => (j === i ? { ...x, w: e.target.value } : x)))} />
          </div>
          <p className="tabular w-20 pb-2 text-end text-muted-foreground">{fmt(area(n(r.l), n(r.w)))} m²</p>
          {rooms.length > 1 && (
            <Button type="button" size="icon-sm" variant="ghost" aria-label="Retirer la pièce" onClick={() => setRooms(rooms.filter((_, j) => j !== i))}>
              <Trash2 />
            </Button>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-end gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => setRooms([...rooms, { l: '', w: '' }])}>
          <Plus /> Ajouter une pièce
        </Button>
        <div className="ms-auto flex flex-col gap-1">
          <Label htmlFor="calc-m2">Ou m² directement</Label>
          <Input id="calc-m2" inputMode="decimal" className="w-28" value={m2Direct} onChange={(e) => setM2Direct(e.target.value)} />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 rounded-xl bg-muted/60 p-3 text-center">
        <div>
          <p className="text-xs text-muted-foreground">Surface</p>
          <p className="tabular text-lg font-semibold">{fmt(m2)} m²</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Dalles 40×40</p>
          <p className="tabular text-lg font-semibold text-primary">{tiles}</p>
          {tiles > 0 && <p className="text-[11px] text-muted-foreground">= {fmt(sold)} m² vendus</p>}
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Périmètre</p>
          <p className="tabular text-lg font-semibold">{fmt(perimeter)} m</p>
        </div>
      </div>
      <div className="flex items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="calc-price">Prix de vente / m² (optionnel)</Label>
          <Input id="calc-price" inputMode="decimal" className="w-36" value={pricePerM2} onChange={(e) => setPricePerM2(e.target.value)} />
        </div>
        {quote > 0 && <p className="tabular pb-2 font-medium">Devis: {fmt(quote, 0)} MAD</p>}
        {onUse && (
          <Button type="button" className="ms-auto" disabled={!tiles} onClick={() => onUse(tiles)}>
            Utiliser {tiles} dalles
          </Button>
        )}
      </div>
    </div>
  );
}

export function CalculatorDialog({ open, onClose, tilesPerM2, onUse }: { open: boolean; onClose: () => void; tilesPerM2?: number; onUse?: (tiles: number) => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CalcIcon className="size-5" /> Calculateur de surface</DialogTitle>
        </DialogHeader>
        <TileCalculator tilesPerM2={tilesPerM2} onUse={onUse && ((t) => { onUse(t); onClose(); })} />
      </DialogContent>
    </Dialog>
  );
}
