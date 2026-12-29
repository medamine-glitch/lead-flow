import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Repeat, Trash2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import type { Deal, Expense, Payment, RecurringExpense, Settings } from '@shared/types';
import { EXPENSE_CATEGORIES, EXPENSE_LABELS } from '@shared/types';
import type { ProductCosts, ProductStats } from '@shared/products';
import { RangePicker, useRange } from '@/components/RangePicker';
import { SupplierOwed, SupplierSettle } from '@/components/finance/SupplierSettle';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useOpenLead } from '@/hooks/useLeads';
import { api, ApiError } from '@/lib/api';
import { dateOnly, money, todayKey } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface FinanceData {
  deals: (Deal & { lead_name: string; paid: number })[];
  payments: (Payment & { lead_name: string })[];
  expenses: Expense[];
  products: ProductStats;
  totals: { revenue: number; expenses: number; net: number; outstanding: number };
}

export default function Finance() {
  const { t } = useI18n();
  const { preset, range, setPreset } = useRange();
  const openLead = useOpenLead();
  const [addExpense, setAddExpense] = useState(false);
  const [tab, setTab] = useState('products');
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['finance', range], queryFn: () => api<FinanceData>(`/finance?from=${range.from}&to=${range.to}`) });
  const reverse = useMutation({
    mutationFn: (id: string) => api(`/expenses/${id}/reverse`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Expense reversed');
      qc.invalidateQueries({ queryKey: ['finance'] });
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t('nav.finance')}</h1>
        <div className="ms-auto flex gap-2">
          <Button onClick={() => setAddExpense(true)}>
            <Plus /> {t('finance.addExpense')}
          </Button>
          <RangePicker preset={preset} onChange={setPreset} />
        </div>
      </header>
      {isLoading || !data ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              [t('stats.revenue'), data.totals.revenue],
              [t('stats.expenses'), data.totals.expenses],
              [t('stats.netProfit'), data.totals.net],
              [t('stats.outstanding'), data.totals.outstanding],
            ].map(([label, v]) => (
              <Card key={label as string} className="p-5">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className={`tabular mt-1 text-2xl font-semibold ${(v as number) < 0 ? 'text-destructive' : ''}`}>{money(v as number)}</p>
              </Card>
            ))}
          </div>
          <SupplierOwed onOpen={() => setTab('supplier')} />
          <ExpenseBreakdown expenses={data.expenses} />
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="flex-wrap">
              <TabsTrigger value="products">Produits</TabsTrigger>
              <TabsTrigger value="supplier">Règlement Mafloor</TabsTrigger>
              <TabsTrigger value="deals">{t('finance.deals')} ({data.deals.length})</TabsTrigger>
              <TabsTrigger value="payments">{t('finance.payments')} ({data.payments.length})</TabsTrigger>
              <TabsTrigger value="expenses">{t('finance.expenses')} ({groupExpenses(data.expenses).length})</TabsTrigger>
              <TabsTrigger value="monthly">Monthly costs</TabsTrigger>
            </TabsList>
            <TabsContent value="products">
              <Products p={data.products} />
            </TabsContent>
            <TabsContent value="supplier">
              <SupplierSettle />
            </TabsContent>
            <TabsContent value="deals">
              <Table head={['Date', 'Lead', 'Title', 'Status', t('finance.amount'), t('finance.paid'), t('finance.balance')]}>
                {data.deals.map((d) => (
                  <tr key={d.id} className="cursor-pointer border-t hover:bg-muted/50" onClick={() => openLead(d.lead_code)}>
                    <td className="py-2">{dateOnly(d.won_at || d.created_at)}</td>
                    <td className="font-medium">{d.lead_name}</td>
                    <td>{d.title}</td>
                    <td><Badge variant={d.status === 'won' ? 'default' : 'secondary'}>{d.status}</Badge></td>
                    <td className="text-end">{money(d.amount)}</td>
                    <td className="text-end">{money(d.paid)}</td>
                    <td className={`text-end ${d.amount - d.paid > 0 ? 'font-medium text-amber-600' : 'text-muted-foreground'}`}>{money(Math.max(0, d.amount - d.paid))}</td>
                  </tr>
                ))}
              </Table>
            </TabsContent>
            <TabsContent value="payments">
              <Table head={['Date', 'Lead', t('finance.method'), 'Note', t('finance.amount')]}>
                {data.payments.map((p) => (
                  <tr key={p.id} className="cursor-pointer border-t hover:bg-muted/50" onClick={() => openLead(p.lead_code)}>
                    <td className="py-2">{dateOnly(p.paid_at)}</td>
                    <td className="font-medium">{p.lead_name}</td>
                    <td className="capitalize">{p.method}</td>
                    <td className="text-muted-foreground">{p.note}</td>
                    <td className="text-end font-medium">{money(p.amount)}</td>
                  </tr>
                ))}
              </Table>
            </TabsContent>
            <TabsContent value="expenses">
              <Table head={['Date', t('finance.category'), t('lead.campaign'), 'Note', t('finance.amount'), '']}>
                {groupExpenses(data.expenses).map((e) => (
                  <tr key={e.id} className="border-t" title={e.parts > 1 ? `${e.parts} lignes (corrections de la feuille) regroupées` : undefined}>
                    <td className="py-2">{dateOnly(e.date)}</td>
                    <td>{EXPENSE_LABELS[e.category] ?? e.category}</td>
                    <td className="text-muted-foreground">{e.campaign}</td>
                    <td className="max-w-64 truncate text-muted-foreground">{e.note}</td>
                    <td className={`text-end font-medium ${e.amount < 0 ? 'text-emerald-600' : ''}`}>{money(e.amount)}</td>
                    <td className="text-end">
                      {e.amount > 0 && e.parts === 1 && (
                        <Button size="icon-sm" variant="ghost" aria-label="Reverse expense" title="Reverse (append a correction)" onClick={() => confirm('Append a reversal for this expense?') && reverse.mutate(e.id)}>
                          <Undo2 />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </Table>
            </TabsContent>
            <TabsContent value="monthly">
              <MonthlyCosts />
            </TabsContent>
          </Tabs>
        </>
      )}
      {addExpense && <ExpenseDialog onClose={() => setAddExpense(false)} />}
    </div>
  );
}

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <Card className="overflow-x-auto p-3">
      <table className="tabular w-full min-w-[640px] text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th key={i} className={`py-1.5 font-medium ${i >= head.length - 3 && h ? 'text-end' : 'text-start'}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </Card>
  );
}

function ExpenseDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const campaigns = useQuery({ queryKey: ['campaigns'], queryFn: () => api<{ campaigns: { id: string; name: string; utm_campaign: string }[] }>('/campaigns') });
  const [f, setF] = useState({ category: 'ads', amount: '', campaign: '', date: todayKey(), note: '' });
  const [monthly, setMonthly] = useState(false);
  const save = useMutation({
    mutationFn: async () => {
      if (!monthly) return api('/expenses', { body: { ...f, amount: Number(f.amount) } });
      // Monthly: save a rule; the server adds this month's expense now and every next month on the same day.
      const { settings } = await api<{ settings: Settings }>('/settings');
      const rule: RecurringExpense = { id: Math.random().toString(36).slice(2, 12), category: f.category, amount: Number(f.amount), day: Math.min(Number(f.date.slice(8, 10)), 28), note: f.note, start: f.date };
      return api('/settings', { method: 'PATCH', body: { recurring_expenses: [...(settings.recurring_expenses ?? []), rule] } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      toast.success(t('common.saved'));
      qc.invalidateQueries({ queryKey: ['finance'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed'),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('finance.addExpense')}</DialogTitle>
        </DialogHeader>
        <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ex-cat">{t('finance.category')}</Label>
            <Select id="ex-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{EXPENSE_LABELS[c] ?? c}</option>)}
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ex-amount">{t('finance.amount')}</Label>
            <Input id="ex-amount" type="number" min={0.01} step="0.01" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} autoFocus />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ex-date">{t('finance.date')}</Label>
            <Input id="ex-date" type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ex-cmp">{t('lead.campaign')}</Label>
            <Select id="ex-cmp" value={f.campaign} onChange={(e) => setF({ ...f, campaign: e.target.value })}>
              <option value="">—</option>
              {campaigns.data?.campaigns.map((c) => <option key={c.id} value={c.utm_campaign}>{c.name}</option>)}
            </Select>
          </div>
          <div className="col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="ex-note">Note</Label>
            <Input id="ex-note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </div>
          <label className="col-span-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={monthly} onChange={(e) => setMonthly(e.target.checked)} />
            <Repeat className="size-4" /> Repeat every month (subscription, rent...)
          </label>
          <p className="col-span-2 text-xs text-muted-foreground">Ad spend: category “ads” + campaign, so CPL, CAC and ROAS are computed per campaign.</p>
          <div className="col-span-2 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={save.isPending || !f.amount}>{t('common.save')}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Total per expense type for the selected period (ads, phone, travel...). */
function ExpenseBreakdown({ expenses }: { expenses: Expense[] }) {
  const sums = new Map<string, number>();
  for (const e of expenses) sums.set(e.category, (sums.get(e.category) ?? 0) + e.amount);
  const rows = [...sums.entries()].filter(([, v]) => Math.abs(v) > 0.005).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return null;
  return (
    <Card className="flex flex-wrap gap-x-6 gap-y-2 p-4 text-sm">
      {rows.map(([cat, v]) => (
        <div key={cat}>
          <span className="text-muted-foreground">{EXPENSE_LABELS[cat] ?? cat}: </span>
          <span className="tabular font-medium">{money(v)}</span>
        </div>
      ))}
    </Card>
  );
}

function MonthlyCosts() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api<{ settings: Settings }>('/settings') });
  const rules = data?.settings.recurring_expenses ?? [];
  const remove = useMutation({
    mutationFn: (id: string) => api('/settings', { method: 'PATCH', body: { recurring_expenses: rules.filter((r) => r.id !== id) } }),
    onSuccess: () => {
      toast.success('Stopped. Months already charged stay in Expenses.');
      qc.invalidateQueries({ queryKey: ['settings'] });
    },
  });
  return (
    <Card className="p-4 text-sm">
      <p className="mb-3 text-muted-foreground">These costs are added to Expenses automatically every month. To add one, use “Add expense” and tick “Repeat every month”.</p>
      {rules.length === 0 ? (
        <p className="text-muted-foreground">No monthly costs yet.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {rules.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2">
              <span className="font-medium">{EXPENSE_LABELS[r.category] ?? r.category}</span>
              <span className="text-muted-foreground">{r.note}</span>
              <span className="text-muted-foreground">every month on day {r.day}</span>
              <span className="tabular ms-auto font-medium">{money(r.amount)}</span>
              <Button size="icon-sm" variant="ghost" aria-label="Stop this monthly cost" onClick={() => confirm('Stop adding this cost every month?') && remove.mutate(r.id)}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * The sheet sync never edits an expense line: a change in the sheet adds a "Correction feuille" line with the
 * difference. Show one line per order and type (corrections merged); lines that cancel out are hidden.
 */
function groupExpenses(expenses: Expense[]): (Expense & { parts: number })[] {
  const key = (e: Expense) => {
    const m = e.note.match(/\(ligne (\d+)\)\s*$/);
    if (!m) return e.id;
    const who = e.note.replace(/^Correction feuille \(ligne \d+\): /, '').replace(/^(TTC: 20% du profit|TVA) - /, '');
    return `${e.category}|${who}`;
  };
  const groups = new Map<string, Expense & { parts: number }>();
  for (const e of [...expenses].sort((a, b) => (a.created_at < b.created_at ? -1 : 1))) {
    const k = key(e);
    const g = groups.get(k);
    if (!g) groups.set(k, { ...e, note: e.note.replace(/^Correction feuille \(ligne \d+\): /, ''), parts: 1 });
    else {
      g.amount = Math.round((g.amount + e.amount) * 100) / 100;
      g.parts++;
      if (e.date < g.date) g.date = e.date;
    }
  }
  return [...groups.values()].filter((g) => g.parts === 1 || Math.abs(g.amount) >= 0.01).sort((a, b) => (a.date < b.date ? 1 : -1));
}

const fmt = (n: number, d = 0) => n.toLocaleString('fr-FR', { maximumFractionDigits: d });
const COLOR_DOT: Record<string, string> = { noir: '#111827', gris: '#9ca3af', bleu: '#2563eb', 'bleu ciel': '#7dd3fc', rouge: '#dc2626', jaune: '#facc15', orange: '#f97316', vert: '#16a34a', beige: '#d6c3a5', blanc: '#f9fafb', marron: '#78350f' };

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="tabular mt-1 text-xl font-semibold">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
    </Card>
  );
}

function Products({ p }: { p: ProductStats }) {
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api<{ settings: Settings }>('/settings') });
  const costs = data?.settings.product_costs;
  const top = p.colors[0];
  if (!p.orders) return <Card className="p-4 text-sm text-muted-foreground">Aucune commande avec des dalles sur cette période.</Card>;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        {p.orders} commandes ({p.confirmed} confirmées, {p.open} en cours), d’après la feuille des commandes.
      </p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Dalles vendues" value={fmt(p.tiles)} sub={`${fmt(p.m2, 2)} m²`} />
        <Stat label="Plinthes (Q bande)" value={fmt(p.plinthes)} />
        <Stat label="Angles (Q par coin)" value={fmt(p.angles)} />
        <Stat label="Couleur la plus vendue" value={top ? top.color.toUpperCase() : '—'} sub={top ? `${fmt(top.tiles)} dalles · ${fmt(top.m2, 2)} m²` : undefined} />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Vendu (prix final + avance)" value={money(p.sold)} />
        <Stat label="Mafloor prix (avec livraison)" value={money(p.mafloor)} sub={`Produits ${money(p.mafloor - p.delivery)} · Livraison ${money(p.delivery)}`} />
        <Stat label="Profit (vendu − mafloor prix)" value={money(p.profit)} />
        <Stat
          label="Coût d’achat (prix Mafloor)"
          value={money(p.cost.total)}
          sub={`Dalles ${money(p.cost.tiles)} · Plinthes ${money(p.cost.plinthes)} · Angles ${money(p.cost.angles)}`}
        />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card className="overflow-x-auto p-3">
          <p className="mb-2 text-sm font-medium">Par couleur</p>
          <table className="tabular w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr><th className="py-1 text-start font-medium">Couleur</th><th className="text-end font-medium">Dalles</th><th className="text-end font-medium">m²</th><th className="text-end font-medium">Coût d’achat</th></tr>
            </thead>
            <tbody>
              {p.colors.map((c) => (
                <tr key={c.color} className="border-t">
                  <td className="py-1.5"><span className="me-2 inline-block size-3 rounded-full border align-middle" style={{ background: COLOR_DOT[c.color] ?? '#ccc' }} />{c.color.toUpperCase()}</td>
                  <td className="text-end">{fmt(c.tiles)}</td>
                  <td className="text-end">{fmt(c.m2, 2)}</td>
                  <td className="text-end">{money(c.cost)}</td>
                </tr>
              ))}
              {p.unknownColorTiles > 0 && (
                <tr className="border-t text-muted-foreground">
                  <td className="py-1.5">Couleur non précisée</td>
                  <td className="text-end">{fmt(p.unknownColorTiles)}</td>
                  <td className="text-end">{fmt(p.unknownColorTiles / (costs?.tiles_per_m2 || 6.25), 2)}</td>
                  <td className="text-end">{money(p.unknownColorTiles * (costs?.tile ?? 19.2))}</td>
                </tr>
              )}
            </tbody>
          </table>
        </Card>
        <Card className="overflow-x-auto p-3">
          <p className="mb-2 text-sm font-medium">Plus grande surface par client</p>
          <table className="tabular w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr><th className="py-1 text-start font-medium">Client</th><th className="text-end font-medium">Commandes</th><th className="text-end font-medium">Dalles</th><th className="text-end font-medium">m²</th></tr>
            </thead>
            <tbody>
              {p.topClients.map((c) => (
                <tr key={c.lead_code} className="border-t">
                  <td className="py-1.5 font-medium">{c.name}</td>
                  <td className="text-end">{c.orders}</td>
                  <td className="text-end">{fmt(c.tiles)}</td>
                  <td className="text-end">{fmt(c.m2, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
      {costs && <CostsEditor costs={costs} />}
    </div>
  );
}

function CostsEditor({ costs }: { costs: ProductCosts }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ tile: String(costs.tile), tiles_per_m2: String(costs.tiles_per_m2), plinthe: String(costs.plinthe), angle: String(costs.angle), tiles_per_box: String(costs.tiles_per_box ?? 30), box_price: String(costs.box_price ?? 35), pose_price_m2: String(costs.pose_price_m2 ?? 15), return_fee: String(costs.return_fee ?? 25) });
  const save = useMutation({
    mutationFn: () => api('/settings', { method: 'PATCH', body: { product_costs: { ...costs, tile: Number(f.tile), tiles_per_m2: Number(f.tiles_per_m2), plinthe: Number(f.plinthe), angle: Number(f.angle), tiles_per_box: Number(f.tiles_per_box), box_price: Number(f.box_price), pose_price_m2: Number(f.pose_price_m2), return_fee: Number(f.return_fee) } } }),
    onSuccess: () => {
      toast.success('Prix enregistrés');
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['finance'] });
    },
  });
  const m2 = Number(f.tile) * Number(f.tiles_per_m2);
  return (
    <Card className="p-3 text-sm">
      <p className="mb-2 font-medium">Prix d’achat Mafloor</p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {([['tile', 'Dalle (dh)'], ['tiles_per_m2', 'Dalles par m²'], ['plinthe', 'Plinthe (dh)'], ['angle', 'Angle (dh)'], ['tiles_per_box', 'Dalles par carton'], ['box_price', 'Livraison / carton (dh)'], ['pose_price_m2', 'Pose / m² (dh)'], ['return_fee', 'Retour Sapress (dh)']] as const).map(([k, label]) => (
          <div key={k} className="flex flex-col gap-1">
            <Label htmlFor={`pc-${k}`}>{label}</Label>
            <Input id={`pc-${k}`} type="number" step="0.01" min={0} className="w-28" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
          </div>
        ))}
        <p className="pb-2 text-muted-foreground">= {fmt(m2, 2)} dh / m²</p>
        <Button type="submit" size="sm" disabled={save.isPending}>Enregistrer</Button>
      </form>
    </Card>
  );
}
