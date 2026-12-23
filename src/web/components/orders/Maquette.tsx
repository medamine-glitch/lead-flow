import { Eraser, Paintbrush } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { TILE_COLORS, tileSide, tilesForRoom } from '@shared/orders';
import { Button } from '@/components/ui/button';
import { Input, Label, Select } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export type TileColor = (typeof TILE_COLORS)[number];
export const TILE_HEX: Record<TileColor, string> = { NOIR: '#111827', GRIS: '#9ca3af', BLEU: '#2563eb', 'BLEU CIEL': '#7dd3fc', ROUGE: '#dc2626', JAUNE: '#facc15', ORANGE: '#f97316', VERT: '#16a34a' };

const MAX_SIDE = 150; // tiles per side drawn (60 m); beyond that the drawing is not useful on a phone
const n = (s: string) => Number(String(s).replace(',', '.')) || 0;
const fmt = (v: number, d = 2) => v.toLocaleString('fr-FR', { maximumFractionDigits: d });

/**
 * Calepinage (layout mock-up): the floor drawn tile by tile from the room size (each side rounded up to
 * whole tiles, like the calculator), a background colour, an optional centred rectangle in another colour
 * (distance from the walls in tiles), and free painting tile by tile (logos, letters). Counts per colour
 * update live and can be sent to the order.
 */
export function Maquette({ tilesPerM2 = 6.25, onUse }: { tilesPerM2?: number; onUse?: (colors: Partial<Record<TileColor, number>>) => void }) {
  const costs = { tiles_per_m2: tilesPerM2 };
  const side = tileSide(costs);
  const [l, setL] = useState('');
  const [w, setW] = useState('');
  const [base, setBase] = useState<TileColor>('GRIS');
  const [rect, setRect] = useState(false);
  const [rectColor, setRectColor] = useState<TileColor>('BLEU');
  const [margin, setMargin] = useState('2');
  const [brush, setBrush] = useState<TileColor | 'erase' | null>(null);
  const [painted, setPainted] = useState<Record<string, TileColor>>({});
  const painting = useRef(false);

  const g = tilesForRoom(n(l), n(w), costs);
  const rows = Math.min(g.rows, MAX_SIDE);
  const cols = Math.min(g.cols, MAX_SIDE);
  const tooBig = g.rows > MAX_SIDE || g.cols > MAX_SIDE;
  const m = Math.max(0, Math.floor(n(margin)));

  const colorAt = (r: number, c: number): TileColor => {
    const p = painted[`${r},${c}`];
    if (p) return p;
    if (rect && r >= m && c >= m && r < rows - m && c < cols - m) return rectColor;
    return base;
  };

  const counts = useMemo(() => {
    const out: Partial<Record<TileColor, number>> = {};
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out[colorAt(r, c)] = (out[colorAt(r, c)] ?? 0) + 1;
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, cols, base, rect, rectColor, m, painted]);
  const rectTiles = rect ? Math.max(rows - 2 * m, 0) * Math.max(cols - 2 * m, 0) : 0;

  const paint = (r: number, c: number) => {
    if (!brush) return;
    const k = `${r},${c}`;
    setPainted((p) => {
      if (brush === 'erase') {
        if (!(k in p)) return p;
        const { [k]: _drop, ...rest } = p;
        return rest;
      }
      return p[k] === brush ? p : { ...p, [k]: brush };
    });
  };

  // drawing geometry (SVG units: 1 tile = 10)
  const U = 10;
  const pad = 18;
  const W = cols * U;
  const H = rows * U;
  const metres = (count: number) => Array.from({ length: Math.floor(count * side + 1e-9) }, (_, i) => i + 1);

  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="mq-l">Longueur (m)</Label>
          <Input id="mq-l" inputMode="decimal" placeholder="4,4" value={l} onChange={(e) => setL(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="mq-w">Largeur (m)</Label>
          <Input id="mq-w" inputMode="decimal" placeholder="5" value={w} onChange={(e) => setW(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="mq-base">Couleur du fond</Label>
          <ColorSelect id="mq-base" value={base} onChange={setBase} />
        </div>
        <label className="flex items-end gap-2 pb-2">
          <input type="checkbox" className="size-4" checked={rect} onChange={(e) => setRect(e.target.checked)} />
          Rectangle au centre
        </label>
        {rect && (
          <>
            <div className="flex flex-col gap-1">
              <Label htmlFor="mq-rc">Couleur du rectangle</Label>
              <ColorSelect id="mq-rc" value={rectColor} onChange={setRectColor} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="mq-m">Distance des murs (dalles)</Label>
              <Input id="mq-m" inputMode="numeric" value={margin} onChange={(e) => setMargin(e.target.value.replace(/[^\d]/g, ''))} />
              <span className="text-[11px] text-muted-foreground">
                = {fmt(m * side)} m · rectangle {Math.max(rows - 2 * m, 0)} × {Math.max(cols - 2 * m, 0)} = {rectTiles} dalles
              </span>
            </div>
          </>
        )}
      </div>

      {g.tiles > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="me-1 flex items-center gap-1 text-xs text-muted-foreground">
              <Paintbrush className="size-3.5" /> Peindre :
            </span>
            {TILE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                title={c}
                aria-label={`Peindre en ${c}`}
                aria-pressed={brush === c}
                onClick={() => setBrush(brush === c ? null : c)}
                className={cn('size-7 rounded-md border-2 transition-transform', brush === c ? 'scale-110 border-foreground' : 'border-transparent')}
                style={{ background: TILE_HEX[c] }}
              />
            ))}
            <Button type="button" size="icon-sm" variant={brush === 'erase' ? 'secondary' : 'ghost'} aria-label="Gomme" title="Gomme" onClick={() => setBrush(brush === 'erase' ? null : 'erase')}>
              <Eraser />
            </Button>
            {Object.keys(painted).length > 0 && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setPainted({})}>
                Tout effacer
              </Button>
            )}
          </div>
          {brush && <p className="-mt-1 text-[11px] text-muted-foreground">Touchez ou glissez sur les dalles pour les colorer. Touchez la couleur à nouveau pour arrêter.</p>}

          <div className="overflow-auto rounded-xl border bg-white p-1">
            <svg
              viewBox={`${-pad} ${-pad} ${W + pad + 2} ${H + pad + 2}`}
              className={cn('mx-auto block max-h-[55dvh] w-full', brush ? 'cursor-crosshair touch-none' : '')}
              style={{ aspectRatio: `${W + pad + 2} / ${H + pad + 2}` }}
              onPointerUp={() => (painting.current = false)}
              onPointerLeave={() => (painting.current = false)}
              role="img"
              aria-label={`Maquette ${g.rows} × ${g.cols} dalles`}
            >
              {metres(cols).map((x) => (
                <g key={`x${x}`}>
                  <line x1={(x / side) * U} x2={(x / side) * U} y1={-6} y2={0} stroke="#111" strokeWidth={0.6} />
                  <text x={(x / side) * U} y={-8} fontSize={6} textAnchor="middle" fill="#334155">{x} m</text>
                </g>
              ))}
              {metres(rows).map((y) => (
                <g key={`y${y}`}>
                  <line y1={(y / side) * U} y2={(y / side) * U} x1={-6} x2={0} stroke="#111" strokeWidth={0.6} />
                  <text x={-8} y={(y / side) * U + 2} fontSize={6} textAnchor="end" fill="#334155">{y}</text>
                </g>
              ))}
              {Array.from({ length: rows }, (_, r) =>
                Array.from({ length: cols }, (_, c) => (
                  <rect
                    key={`${r},${c}`}
                    x={c * U}
                    y={r * U}
                    width={U}
                    height={U}
                    fill={TILE_HEX[colorAt(r, c)]}
                    stroke="#ffffff"
                    strokeWidth={0.6}
                    onPointerDown={(e) => {
                      if (!brush) return;
                      (e.target as Element).releasePointerCapture?.(e.pointerId);
                      painting.current = true;
                      paint(r, c);
                    }}
                    onPointerEnter={() => painting.current && paint(r, c)}
                  />
                )),
              )}
              <rect x={0} y={0} width={W} height={H} fill="none" stroke="#111" strokeWidth={0.8} />
            </svg>
          </div>
          {tooBig && <p className="text-xs text-destructive">Surface trop grande pour le dessin : seules {MAX_SIDE} × {MAX_SIDE} dalles sont dessinées.</p>}

          <div className="rounded-xl bg-muted/60 p-3">
            <p className="mb-2 text-xs text-muted-foreground">
              {g.rows} × {g.cols} = <span className="font-semibold text-foreground">{g.tiles} dalles</span> · {fmt(g.m2)} m² (pièce {fmt(n(l) * n(w))} m²)
            </p>
            <div className="flex flex-wrap gap-2">
              {TILE_COLORS.filter((c) => counts[c]).map((c) => (
                <span key={c} className="inline-flex items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 text-xs">
                  <span className="size-3 rounded-sm border" style={{ background: TILE_HEX[c] }} />
                  {c} <span className="tabular font-semibold">{counts[c]}</span>
                </span>
              ))}
            </div>
          </div>
          {onUse && (
            <Button type="button" disabled={tooBig} onClick={() => onUse(counts)}>
              Utiliser ces couleurs dans la commande
            </Button>
          )}
        </>
      )}
    </div>
  );
}

function ColorSelect({ id, value, onChange }: { id: string; value: TileColor; onChange: (c: TileColor) => void }) {
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value as TileColor)}>
      {TILE_COLORS.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </Select>
  );
}
