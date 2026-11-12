import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight, RefreshCw, Table2 } from 'lucide-react';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { GroupMetrics, Kpis } from '@shared/metrics';
import { pctChange } from '@shared/metrics';
import { RangePicker, useRange } from '@/components/RangePicker';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { dateOnly, money, num, pct, ratio, relative } from '@/lib/format';
import { useI18n, type TKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';

interface DashData {
  kpis: Kpis & { outstanding: number };
  previous: Kpis;
  series: { date: string; whatsapp: number; form: number; manual: number; revenue: number; expenses: number; clicks: number }[];
  funnel: { step: string; value: number }[];
  lostReasons: { reason: string; count: number }[];
  byHour: { hour: number; leads: number }[];
  byWeekday: { day: string; leads: number }[];
  campaigns: GroupMetrics[];
  bySource: { source: string; leads: number; won: number; conversion: number | null; revenue: number }[];
  leaderboard: { user_id: string; name: string; calls: number; contacts: number; won: number; booked: number; contactRate: number | null }[];
  statsUpdatedAt: string;
  range: { from: string; to: string; prev: { from: string; to: string } };
}

const S1 = 'var(--series-1)';
const S2 = 'var(--series-2)';
const S3 = 'var(--series-3)';
const axis = { stroke: 'var(--chart-axis)', fontSize: 11, tickLine: false, axisLine: false } as const;
const tooltipStyle = { contentStyle: { background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: 12, fontSize: 12, color: 'hsl(var(--popover-foreground))' }, cursor: { fill: 'hsl(var(--muted))', opacity: 0.6 } };

type Fmt = 'num' | 'money' | 'pct' | 'ratio';
const fmt = (v: number | null, f: Fmt) => (f === 'money' ? money(v, { compact: true }) : f === 'pct' ? pct(v) : f === 'ratio' ? ratio(v) : num(v));

const KPIS: { key: keyof Kpis | 'outstanding'; label: TKey; f: Fmt; invert?: boolean; hero?: boolean }[] = [
  { key: 'revenue', label: 'stats.revenue', f: 'money', hero: true },
  { key: 'netProfit', label: 'stats.netProfit', f: 'money', hero: true },
  { key: 'expenses', label: 'stats.expenses', f: 'money', invert: true, hero: true },
  { key: 'leads', label: 'stats.leads', f: 'num', hero: true },
  { key: 'clicks', label: 'stats.clicks', f: 'num' },
  { key: 'waLeads', label: 'stats.messages', f: 'num' },
  { key: 'clickToMessageRate', label: 'stats.ctm', f: 'pct' },
  { key: 'calls', label: 'stats.calls', f: 'num' },
  { key: 'contactRate', label: 'stats.contactRate', f: 'pct' },
  { key: 'won', label: 'stats.won', f: 'num' },
  { key: 'conversionRate', label: 'stats.conversion', f: 'pct' },
  { key: 'booked', label: 'stats.booked', f: 'money' },
  { key: 'avgDealValue', label: 'stats.avgDeal', f: 'money' },
  { key: 'costPerLead', label: 'stats.cpl', f: 'money', invert: true },
  { key: 'cac', label: 'stats.cac', f: 'money', invert: true },
  { key: 'roas', label: 'stats.roas', f: 'ratio' },
  { key: 'outstanding', label: 'stats.outstanding', f: 'money' },
];

export default function Dashboard() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { preset, range, setPreset } = useRange();
  const [tables, setTables] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['dashboard', range], queryFn: () => api<DashData>(`/dashboard?from=${range.from}&to=${range.to}`), staleTime: 60_000 });
  const refresh = useMutation({ mutationFn: () => api('/dashboard/refresh', { body: { days: 35 } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['dashboard'] }) });

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t('nav.dashboard')}</h1>
        <div className="ms-auto flex items-center gap-2">
          {data?.statsUpdatedAt && <span className="hidden text-xs text-muted-foreground sm:inline">updated {relative(data.statsUpdatedAt)}</span>}
          <Button variant="ghost" size="icon" onClick={() => refresh.mutate()} disabled={refresh.isPending} aria-label="Recompute stats" title="Recompute stats now">
            <RefreshCw className={cn(refresh.isPending && 'animate-spin')} />
          </Button>
          <Button variant={tables ? 'secondary' : 'ghost'} size="icon" onClick={() => setTables((v) => !v)} aria-label="Show data tables" title="Data tables">
            <Table2 />
          </Button>
          <RangePicker preset={preset} onChange={setPreset} />
        </div>
      </header>

      {isLoading || !data ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {KPIS.filter((k) => k.hero).map((k) => <KpiCard key={k.key} k={k} data={data} hero />)}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
            {KPIS.filter((k) => !k.hero).map((k) => <KpiCard key={k.key} k={k} data={data} />)}
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">{t('stats.vsPrev')}: {dateOnly(data.range?.prev?.from ?? '')} – {dateOnly(data.range?.prev?.to ?? '')}</p>

          <div className="grid gap-3 lg:grid-cols-2">
            <ChartCard title={t('stats.leadsPerDay')} desc="By source">
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={data.series} barCategoryGap={2}>
                  <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                  <XAxis dataKey="date" {...axis} tickFormatter={(d) => d.slice(5)} minTickGap={16} />
                  <YAxis {...axis} allowDecimals={false} width={28} />
                  <Tooltip {...tooltipStyle} labelFormatter={(d) => dateOnly(String(d))} />
                  <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="whatsapp" name="WhatsApp" stackId="a" fill={S1} stroke="hsl(var(--card))" strokeWidth={1} />
                  <Bar dataKey="form" name="Form" stackId="a" fill={S2} stroke="hsl(var(--card))" strokeWidth={1} />
                  <Bar dataKey="manual" name="Manual" stackId="a" fill={S3} stroke="hsl(var(--card))" strokeWidth={1} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title={t('stats.revVsExp')} desc={`Cash received vs money spent (${data.series.length} days)`}>
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={data.series}>
                  <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                  <XAxis dataKey="date" {...axis} tickFormatter={(d) => d.slice(5)} minTickGap={16} />
                  <YAxis {...axis} width={48} tickFormatter={(v) => money(v, { compact: true })} />
                  <Tooltip {...tooltipStyle} cursor={{ stroke: 'var(--chart-axis)' }} formatter={(v) => money(Number(v))} labelFormatter={(d) => dateOnly(String(d))} />
                  <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey="revenue" name={t('stats.revenue')} stroke={S1} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                  <Line type="monotone" dataKey="expenses" name={t('stats.expenses')} stroke={S2} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>
          </div>

          <div className="grid gap-3 lg:grid-cols-3">
            <ChartCard title={t('stats.funnel')} desc="Leads created in the period">
              <Funnel steps={data.funnel} />
            </ChartCard>
            <ChartCard title={t('stats.lostReasons')}>
              <HBar data={data.lostReasons.map((r) => ({ label: r.reason.replace(/_/g, ' '), value: r.count }))} />
            </ChartCard>
            <ChartCard title="By source">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr><th className="py-1 text-start font-medium">Source</th><th className="text-end font-medium">Leads</th><th className="text-end font-medium">Won</th><th className="text-end font-medium">Conv.</th><th className="text-end font-medium">Revenue</th></tr>
                </thead>
                <tbody className="tabular">
                  {data.bySource.map((s) => (
                    <tr key={s.source} className="border-t">
                      <td className="py-1.5 capitalize">{s.source}</td><td className="text-end">{s.leads}</td><td className="text-end">{s.won}</td><td className="text-end">{pct(s.conversion)}</td><td className="text-end">{money(s.revenue, { compact: true })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ChartCard>
          </div>

          <ChartCard title={t('stats.bestCampaigns')} desc="Clicks → real messages, cost and return per campaign">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    {['Campaign', 'Clicks', 'Messages', 'Click→msg', 'Leads', 'Spend', 'CPL', 'Won', 'CAC', 'Revenue', 'ROAS', 'ROI'].map((h, i) => (
                      <th key={h} className={cn('py-1.5 font-medium', i === 0 ? 'text-start' : 'text-end')}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="tabular">
                  {data.campaigns.map((c) => (
                    <tr key={c.key} className="border-t">
                      <td className="max-w-48 truncate py-2 font-medium">{c.key}</td>
                      <td className="text-end">{num(c.clicks)}</td>
                      <td className="text-end">{num(c.waLeads)}</td>
                      <td className="text-end">{pct(c.clickToMessageRate)}</td>
                      <td className="text-end">{num(c.leads)}</td>
                      <td className="text-end">{money(c.adSpend, { compact: true })}</td>
                      <td className="text-end">{money(c.costPerLead)}</td>
                      <td className="text-end">{num(c.won)}</td>
                      <td className="text-end">{money(c.cac)}</td>
                      <td className="text-end">{money(c.revenue, { compact: true })}</td>
                      <td className="text-end">{ratio(c.roas)}</td>
                      <td className={cn('text-end', c.roi !== null && c.roi < 0 && 'text-destructive')}>{pct(c.roi, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ChartCard>

          <div className="grid gap-3 lg:grid-cols-3">
            <ChartCard title={t('stats.byHour')}>
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={data.byHour}>
                  <XAxis dataKey="hour" {...axis} interval={2} />
                  <YAxis {...axis} allowDecimals={false} width={24} />
                  <Tooltip {...tooltipStyle} labelFormatter={(h) => `${h}:00`} />
                  <Bar dataKey="leads" name="Leads" fill={S1} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title={t('stats.byDay')}>
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={data.byWeekday}>
                  <XAxis dataKey="day" {...axis} />
                  <YAxis {...axis} allowDecimals={false} width={24} />
                  <Tooltip {...tooltipStyle} />
                  <Bar dataKey="leads" name="Leads" fill={S1} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title={t('stats.leaderboard')}>
              <ol className="flex flex-col gap-2">
                {data.leaderboard.map((a, i) => (
                  <li key={a.user_id} className="flex items-center gap-3 text-sm">
                    <span className="w-5 text-center text-muted-foreground">{i + 1}</span>
                    <span className="flex-1 truncate font-medium">{a.name}</span>
                    <span className="tabular text-xs text-muted-foreground">{a.calls} calls · {pct(a.contactRate, 0)}</span>
                    <span className="tabular w-20 text-end font-semibold">{a.won} won</span>
                  </li>
                ))}
                {data.leaderboard.length === 0 && <p className="text-sm text-muted-foreground">No activity in this period.</p>}
              </ol>
            </ChartCard>
          </div>

          {tables && (
            <ChartCard title="Daily data">
              <div className="max-h-96 overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-card text-xs text-muted-foreground"><tr>{['Date', 'Clicks', 'WhatsApp', 'Form', 'Manual', 'Revenue', 'Expenses'].map((h) => <th key={h} className="py-1 text-start font-medium">{h}</th>)}</tr></thead>
                  <tbody className="tabular">
                    {data.series.map((r) => (
                      <tr key={r.date} className="border-t"><td className="py-1">{r.date}</td><td>{r.clicks}</td><td>{r.whatsapp}</td><td>{r.form}</td><td>{r.manual}</td><td>{money(r.revenue)}</td><td>{money(r.expenses)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </ChartCard>
          )}
        </>
      )}
    </div>
  );
}

function KpiCard({ k, data, hero }: { k: (typeof KPIS)[number]; data: DashData; hero?: boolean }) {
  const { t } = useI18n();
  const cur = (data.kpis as unknown as Record<string, number | null>)[k.key] ?? null;
  const prev = k.key === 'outstanding' ? null : ((data.previous as unknown as Record<string, number | null>)[k.key] ?? null);
  const delta = pctChange(cur, prev);
  const good = delta === null ? null : k.invert ? delta < 0 : delta > 0;
  return (
    <Card className={cn('p-4', hero && 'p-5')}>
      <p className="text-xs text-muted-foreground">{t(k.label)}</p>
      <p className={cn('tabular mt-1 font-semibold tracking-tight', hero ? 'text-3xl' : 'text-xl')}>{fmt(cur, k.f)}</p>
      {delta !== null && Math.abs(delta) >= 0.5 && (
        <p className={cn('mt-1 flex items-center gap-0.5 text-xs', good ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive')}>
          {delta > 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
          {Math.abs(delta).toFixed(0)}%
        </p>
      )}
    </Card>
  );
}

function ChartCard({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {desc && <CardDescription>{desc}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Funnel({ steps }: { steps: { step: string; value: number }[] }) {
  const max = Math.max(1, ...steps.map((s) => s.value));
  return (
    <ol className="flex flex-col gap-2">
      {steps.map((s, i) => (
        <li key={s.step} title={`${s.step}: ${s.value}`}>
          <div className="mb-0.5 flex justify-between text-xs">
            <span className="text-muted-foreground">{s.step}</span>
            <span className="tabular font-medium">
              {num(s.value)}
              {i > 0 && steps[i - 1].value > 0 && <span className="ms-1 text-muted-foreground">({pct(s.value / steps[i - 1].value, 0)})</span>}
            </span>
          </div>
          <div className="h-3 rounded-full bg-muted">
            <div className="h-full rounded-full" style={{ width: `${(s.value / max) * 100}%`, backgroundColor: 'var(--series-1)' }} />
          </div>
        </li>
      ))}
    </ol>
  );
}

function HBar({ data }: { data: { label: string; value: number }[] }) {
  if (data.length === 0) return <p className="text-sm text-muted-foreground">Nothing lost in this period 🎉</p>;
  const max = Math.max(...data.map((d) => d.value));
  return (
    <ul className="flex flex-col gap-2">
      {data.map((d) => (
        <li key={d.label} title={`${d.label}: ${d.value}`}>
          <div className="mb-0.5 flex justify-between text-xs">
            <span className="capitalize text-muted-foreground">{d.label}</span>
            <span className="tabular font-medium">{d.value}</span>
          </div>
          <div className="h-2.5 rounded-full bg-muted">
            <div className="h-full rounded-full" style={{ width: `${(d.value / max) * 100}%`, backgroundColor: 'var(--series-2)' }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
