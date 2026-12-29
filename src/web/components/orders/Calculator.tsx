import { Calculator as CalcIcon, FileText, LayoutGrid, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { area, tilesFor, tilesForRoom } from '@shared/orders';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Maquette, type TileColor } from './Maquette';
import { QuoteDialog, type QuoteLead } from './QuoteDialog';

const n = (s: string) => Number(String(s).replace(',', '.')) || 0;
const fmt = (v: number, d = 2) => v.toLocaleString('fr-FR', { maximumFractionDigits: d });

/**
 * Surface calculator for calls. Each room is tiled row by row: length / 0.40 m and width / 0.40 m are each
 * rounded UP to whole tiles (a cut tile is a whole tile), then multiplied: 4.4 × 5 m = 11 × 13 = 143 tiles
 * = 22.88 m². A surface typed directly in m² is converted with tiles per m² and rounded up.
 * Optional selling price per m² for a quick quote (on the m² of tiles counted).
 */
export function TileCalculator({ tilesPerM2 = 6.25, onUse, onQuote }: { tilesPerM2?: number; onUse?: (tiles: number) => void; onQuote?: (tiles: number) => void }) {
  const [rooms, setRooms] = useState([{ l: '', w: '' }]);
  const [m2Direct, setM2Direct] = useState('');
  const [pricePerM2, setPricePerM2] = useState('');
  const costs = { tiles_per_m2: tilesPerM2 };
  const grid = rooms.map((r) => tilesForRoom(n(r.l), n(r.w), costs));
  const roomsM2 = Math.round(rooms.reduce((a, r) => a + area(n(r.l), n(r.w)), 0) * 10000) / 10000;
  const tiles = grid.reduce((a, g) => a + g.tiles, 0) + tilesFor(n(m2Direct), costs);
  const sold = Math.round((tiles / tilesPerM2) * 100) / 100;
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
          <p className="tabular w-24 pb-1 text-end text-xs leading-tight text-muted-foreground">
            {grid[i].tiles > 0 ? (
              <>
                {grid[i].rows} × {grid[i].cols} = <span className="font-medium text-foreground">{grid[i].tiles}</span>
                <br />
                {fmt(grid[i].m2)} m²
              </>
            ) : (
              '–'
            )}
          </p>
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
          <p className="text-xs text-muted-foreground">Surface pièces</p>
          <p className="tabular text-lg font-semibold">{fmt(roomsM2 + n(m2Direct))} m²</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Dalles 40×40</p>
          <p className="tabular text-lg font-semibold text-primary">{tiles}</p>
          {tiles > 0 && <p className="text-[11px] font-medium text-foreground">= {fmt(sold)} m² vendus</p>}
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
        {onQuote && (
          <Button type="button" variant={onUse ? 'outline' : 'default'} className="ms-auto" disabled={!tiles} onClick={() => onQuote(tiles)}>
            <FileText /> Faire un devis
          </Button>
        )}
        {onUse && (
          <Button type="button" className={onQuote ? '' : 'ms-auto'} disabled={!tiles} onClick={() => onUse(tiles)}>
            Utiliser {tiles} dalles
          </Button>
        )}
      </div>
    </div>
  );
}

/** Calculator window: "Calcul" (rooms -> tiles) and "Maquette" (calepinage drawing with colours). */
export function CalculatorDialog({
  open,
  onClose,
  tilesPerM2,
  onUse,
  onUseColors,
  initialTab = 'calc',
  quoteLead,
}: {
  open: boolean;
  onClose: () => void;
  tilesPerM2?: number;
  onUse?: (tiles: number) => void;
  onUseColors?: (colors: Partial<Record<TileColor, number>>) => void;
  initialTab?: 'calc' | 'maquette';
  /** Shows "Faire un devis" (staff only). null = quote without a client card. */
  quoteLead?: QuoteLead | null;
}) {
  const [quoteTiles, setQuoteTiles] = useState<number | null>(null);
  return (
    <>
    {quoteTiles !== null && <QuoteDialog lead={quoteLead ?? undefined} tiles={quoteTiles} onClose={() => setQuoteTiles(null)} />}
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CalcIcon className="size-5" /> Calculateur de surface</DialogTitle>
        </DialogHeader>
        <Tabs defaultValue={initialTab}>
          <TabsList className="mb-3">
            <TabsTrigger value="calc"><CalcIcon className="size-4" /> Calcul</TabsTrigger>
            <TabsTrigger value="maquette"><LayoutGrid className="size-4" /> Maquette</TabsTrigger>
          </TabsList>
          <TabsContent value="calc">
            <TileCalculator
              tilesPerM2={tilesPerM2}
              onUse={onUse && ((t) => { onUse(t); onClose(); })}
              onQuote={quoteLead !== undefined ? (t) => { setQuoteTiles(t); onClose(); } : undefined}
            />
          </TabsContent>
          <TabsContent value="maquette">
            <Maquette tilesPerM2={tilesPerM2} onUse={onUseColors && ((c) => { onUseColors(c); onClose(); })} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
    </>
  );
}
