import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import type { Deal, Expense, Payment } from '@shared/types';
import { EXPENSE_CATEGORIES } from '@shared/types';
import { RangePicker, useRange } from '@/components/RangePicker';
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
  totals: { revenue: number; expenses: number; net: number; outstanding: number };
}

export default function Finance() {
  const { t } = useI18n();
  const { preset, range, setPreset } = useRange();
  const openLead = useOpenLead();
  const [addExpense, setAddExpense] = useState(false);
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
          <Tabs defaultValue="deals">
            <TabsList>
              <TabsTrigger value="deals">{t('finance.deals')} ({data.deals.length})</TabsTrigger>
              <TabsTrigger value="payments">{t('finance.payments')} ({data.payments.length})</TabsTrigger>
              <TabsTrigger value="expenses">{t('finance.expenses')} ({data.expenses.length})</TabsTrigger>
            </TabsList>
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
                {data.expenses.map((e) => (
                  <tr key={e.id} className="border-t">
                    <td className="py-2">{dateOnly(e.date)}</td>
                    <td className="capitalize">{e.category}</td>
                    <td className="text-muted-foreground">{e.campaign}</td>
                    <td className="max-w-64 truncate text-muted-foreground">{e.note}</td>
                    <td className={`text-end font-medium ${e.amount < 0 ? 'text-emerald-600' : ''}`}>{money(e.amount)}</td>
                    <td className="text-end">
                      {e.amount > 0 && (
                        <Button size="icon-sm" variant="ghost" aria-label="Reverse expense" title="Reverse (append a correction)" onClick={() => confirm('Append a reversal for this expense?') && reverse.mutate(e.id)}>
                          <Undo2 />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </Table>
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
  const save = useMutation({
    mutationFn: () => api('/expenses', { body: { ...f, amount: Number(f.amount) } }),
    onSuccess: () => {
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
              {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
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
