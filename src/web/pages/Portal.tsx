import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, KeyRound, LogOut, PackageCheck, ShoppingCart } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { deliveryFor, TILE_COLORS } from '@shared/orders';
import { CalculatorDialog } from '@/components/orders/Calculator';
import { TILE_HEX, type TileColor } from '@/components/orders/Maquette';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, ApiError } from '@/lib/api';
import { clearPersisted } from '@/lib/persist';
import { cn } from '@/lib/utils';

export interface PortalMe {
  reseller: {
    id: string;
    name: string;
    company: string;
    email: string;
    phone: string;
    city: string;
    address: string;
    status: string;
    prices: { tile: number; plinthe: number; angle: number; delivery_included: boolean };
  };
  costs: { tiles_per_m2: number; tiles_per_box: number; box_price: number };
  currency: string;
}

interface PortalOrders {
  sent: { id: string; status: string; date: string; colors: Record<string, number>; tiles: number; plinthes: number; angles: number; total: number; city: string; note: string; review_note: string; created_at: string }[];
  history: { id: string; title: string; status: string; at: string; tiles: number; colors: Record<string, number>; total: number }[];
}

const SENT: Record<string, { label: string; color: string }> = {
  pending: { label: 'En attente de validation', color: '#d97706' },
  approved: { label: 'Validée', color: '#16a34a' },
  rejected: { label: 'Refusée', color: '#dc2626' },
};
const r2 = (n: number) => Math.round(n * 100) / 100;
const int = (s: string) => Math.max(0, Math.floor(Number(String(s).replace(/\D/g, '')) || 0));
const dmy = (iso: string) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');

/** The reseller's own space: order at their prices, follow their orders. No staff data is reachable from here. */
export default function Portal({ me }: { me: PortalMe }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState('order');
  const cur = me.currency || 'MAD';
  const fmt = (v: number) => `${v.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ${cur}`;
  const r = me.reseller;

  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    clearPersisted();
    qc.clear();
    navigate('/login', { replace: true });
    window.location.reload();
  };

  return (
    <div className="min-h-dvh bg-muted/30">
      <header className="sticky top-0 z-10 border-b bg-card/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-4">
          <img src="/icons/icon.svg" alt="" className="size-8 rounded-xl" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{r.company || r.name}</p>
            <p className="truncate text-[11px] text-muted-foreground">Espace professionnel</p>
          </div>
          <Button variant="ghost" size="sm" onClick={logout}><LogOut /> Quitter</Button>
        </div>
      </header>
      <main className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="mb-3 grid w-full grid-cols-3 sm:inline-flex sm:w-auto">
            <TabsTrigger value="order"><ShoppingCart className="hidden size-4 sm:block" /> Commander</TabsTrigger>
            <TabsTrigger value="orders"><PackageCheck className="hidden size-4 sm:block" /> Commandes</TabsTrigger>
            <TabsTrigger value="account"><KeyRound className="hidden size-4 sm:block" /> Compte</TabsTrigger>
          </TabsList>
          <TabsContent value="order"><OrderForm me={me} fmt={fmt} onDone={() => setTab('orders')} /></TabsContent>
          <TabsContent value="orders"><MyOrders fmt={fmt} /></TabsContent>
          <TabsContent value="account"><Account me={me} fmt={fmt} /></TabsContent>
        </Tabs>
      </main>
    </div>
  );
}

function OrderForm({ me, fmt, onDone }: { me: PortalMe; fmt: (v: number) => string; onDone: () => void }) {
  const qc = useQueryClient();
  const p = me.reseller.prices;
  const [colors, setColors] = useState<Partial<Record<TileColor, string>>>({});
  const [plinthes, setPlinthes] = useState('');
  const [angles, setAngles] = useState('');
  const [city, setCity] = useState(me.reseller.city);
  const [address, setAddress] = useState(me.reseller.address);
  const [note, setNote] = useState('');
  const [calc, setCalc] = useState(false);

  const counts = useMemo(() => Object.fromEntries(Object.entries(colors).map(([c, v]) => [c, int(v ?? '')]).filter(([, n]) => (n as number) > 0)) as Record<string, number>, [colors]);
  const tiles = Object.values(counts).reduce((a, n) => a + n, 0);
  const pl = int(plinthes);
  const an = int(angles);
  const products = r2(tiles * p.tile + pl * p.plinthe + an * p.angle);
  const delivery = p.delivery_included ? 0 : deliveryFor(tiles, me.costs).price;
  const total = r2(products + delivery);
  const priced = p.tile > 0 || tiles === 0;
  const m2 = tiles / (me.costs.tiles_per_m2 || 6.25);

  const send = useMutation({
    mutationFn: () => api('/portal/orders', { body: { colors: counts, plinthes: pl, angles: an, city, address, note } }),
    onSuccess: () => {
      toast.success('Commande envoyée. Nous la validons au plus vite.');
      setColors({}); setPlinthes(''); setAngles(''); setNote('');
      qc.invalidateQueries({ queryKey: ['portal-orders'] });
      onDone();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Échec de l'envoi"),
  });

  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-2">
          <div>
            <CardTitle>Dalles par couleur</CardTitle>
            <CardDescription>Nombre de dalles ({me.costs.tiles_per_m2} dalles = 1 m²)</CardDescription>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => setCalc(true)}><Calculator /> Calculateur</Button>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
          {TILE_COLORS.map((c) => (
            <label key={c} className="flex items-center gap-2 rounded-xl border p-2">
              <span className="size-5 shrink-0 rounded-md border" style={{ background: TILE_HEX[c] }} />
              <span className="min-w-0 flex-1 truncate text-xs">{c}</span>
              <Input className="h-8 w-20 text-end" inputMode="numeric" placeholder="0" value={colors[c] ?? ''} onChange={(e) => setColors((s) => ({ ...s, [c]: e.target.value.replace(/\D/g, '') }))} aria-label={`Dalles ${c}`} />
            </label>
          ))}
          <label className="flex items-center gap-2 rounded-xl border p-2">
            <span className="min-w-0 flex-1 text-xs">Plinthes</span>
            <Input className="h-8 w-20 text-end" inputMode="numeric" placeholder="0" value={plinthes} onChange={(e) => setPlinthes(e.target.value.replace(/\D/g, ''))} />
          </label>
          <label className="flex items-center gap-2 rounded-xl border p-2">
            <span className="min-w-0 flex-1 text-xs">Angles</span>
            <Input className="h-8 w-20 text-end" inputMode="numeric" placeholder="0" value={angles} onChange={(e) => setAngles(e.target.value.replace(/\D/g, ''))} />
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Livraison</CardTitle></CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">Ville<Input value={city} onChange={(e) => setCity(e.target.value)} /></label>
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">Adresse<Input value={address} onChange={(e) => setAddress(e.target.value)} /></label>
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground sm:col-span-2">Note (optionnel)<Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Date souhaitée, client final, …" /></label>
        </CardContent>
      </Card>

      <Card className="border-primary/40">
        <CardContent className="flex flex-col gap-1.5 p-4 text-sm">
          <Row label={`${tiles} dalles · ${m2.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} m²`} value={priced ? fmt(r2(tiles * p.tile)) : '—'} />
          {(pl > 0 || an > 0) && <Row label={`${pl} plinthes · ${an} angles`} value={fmt(r2(pl * p.plinthe + an * p.angle))} />}
          <Row label={p.delivery_included ? 'Livraison (incluse)' : `Livraison (${deliveryFor(tiles, me.costs).boxes} cartons)`} value={fmt(delivery)} />
          <div className="mt-1 flex items-center justify-between border-t pt-2 text-base font-semibold">
            <span>Total estimé</span>
            <span className="tabular">{priced ? fmt(total) : 'prix à confirmer'}</span>
          </div>
          {!priced && <p className="text-xs text-muted-foreground">Votre prix n'est pas encore défini : notre équipe confirme le prix en validant la commande.</p>}
          <Button type="submit" className="mt-2" disabled={(!tiles && !pl && !an) || send.isPending}>Envoyer la commande</Button>
          <p className="text-[11px] text-muted-foreground">La commande est validée par notre équipe avant la livraison.</p>
        </CardContent>
      </Card>

      <CalculatorDialog
        open={calc}
        onClose={() => setCalc(false)}
        tilesPerM2={me.costs.tiles_per_m2}
        onUse={(t) => {
          const keys = Object.keys(counts);
          const c = (keys.length === 1 ? keys[0] : 'NOIR') as TileColor;
          setColors((s) => ({ ...s, [c]: String(t) }));
          toast.success(`${t} dalles ajoutées en ${c}`);
        }}
        onUseColors={(cs) => setColors(Object.fromEntries(Object.entries(cs).map(([c, n]) => [c, String(n)])))}
      />
    </form>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular">{value}</span>
    </div>
  );
}

function MyOrders({ fmt }: { fmt: (v: number) => string }) {
  const { data, isLoading } = useQuery({ queryKey: ['portal-orders'], queryFn: () => api<PortalOrders>('/portal/orders'), refetchInterval: 60_000 });
  if (isLoading || !data) return <Skeleton className="h-48" />;
  const colorsOf = (c: Record<string, number>) => Object.entries(c).map(([k, v]) => `${k} ${v}`).join(' · ');
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader><CardTitle>Commandes envoyées</CardTitle></CardHeader>
        <CardContent className="divide-y p-0">
          {data.sent.length === 0 && <p className="px-4 pb-4 text-sm text-muted-foreground">Aucune commande envoyée pour l'instant.</p>}
          {data.sent.map((o) => (
            <div key={o.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{dmy(o.created_at)}</span>
                <Badge color={SENT[o.status]?.color} className="ms-auto">{SENT[o.status]?.label ?? o.status}</Badge>
              </div>
              <div className="flex justify-between gap-3">
                <span>{o.tiles} dalles{o.plinthes ? ` · ${o.plinthes} plinthes` : ''}{o.angles ? ` · ${o.angles} angles` : ''}</span>
                <span className="tabular font-medium">{o.total ? fmt(o.total) : 'prix à confirmer'}</span>
              </div>
              {Object.keys(o.colors ?? {}).length > 0 && <span className="text-xs text-muted-foreground">{colorsOf(o.colors)}</span>}
              {o.review_note && <span className={cn('text-xs', o.status === 'rejected' ? 'text-destructive' : 'text-muted-foreground')}>Note : {o.review_note}</span>}
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Historique</CardTitle>
          <CardDescription>Toutes vos commandes enregistrées chez nous</CardDescription>
        </CardHeader>
        <CardContent className="divide-y p-0">
          {data.history.length === 0 && <p className="px-4 pb-4 text-sm text-muted-foreground">Pas encore de commande enregistrée.</p>}
          {data.history.map((d) => (
            <div key={d.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{dmy(d.at)}</span>
                <span className="truncate">{d.title}</span>
                <Badge color={d.status === 'confirmed' ? '#16a34a' : '#d97706'} className="ms-auto">{d.status === 'confirmed' ? 'Confirmée' : 'En cours'}</Badge>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-xs text-muted-foreground">{d.tiles} dalles{Object.keys(d.colors).length ? ` · ${colorsOf(d.colors)}` : ''}</span>
                <span className="tabular font-medium">{fmt(d.total)}</span>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function Account({ me, fmt }: { me: PortalMe; fmt: (v: number) => string }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const p = me.reseller.prices;
  const save = useMutation({
    mutationFn: () => api('/portal/password', { body: { current: cur, next } }),
    onSuccess: () => { toast.success('Mot de passe changé'); setCur(''); setNext(''); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
  });
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader><CardTitle>Vos prix</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-1.5 text-sm">
          <Row label="Dalle" value={p.tile ? fmt(p.tile) : 'à définir'} />
          <Row label="Plinthe" value={p.plinthe ? fmt(p.plinthe) : 'à définir'} />
          <Row label="Angle" value={p.angle ? fmt(p.angle) : 'à définir'} />
          <p className="text-xs text-muted-foreground">{p.delivery_included ? 'Livraison incluse.' : `Livraison : ${fmt(me.costs.box_price)} par carton de ${me.costs.tiles_per_box} dalles.`}</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Changer le mot de passe</CardTitle><CardDescription>{me.reseller.email}</CardDescription></CardHeader>
        <CardContent>
          <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <Input type="password" autoComplete="current-password" placeholder="Mot de passe actuel" value={cur} onChange={(e) => setCur(e.target.value)} aria-label="Mot de passe actuel" />
            <Input type="password" autoComplete="new-password" minLength={8} placeholder="Nouveau (8+)" value={next} onChange={(e) => setNext(e.target.value)} aria-label="Nouveau mot de passe" />
            <Button type="submit" disabled={!cur || next.length < 8 || save.isPending}>Changer</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
