import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CalendarClock, PhoneCall, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatPhone } from '@shared/phone';
import { OutcomeBadge, StageBadge } from '@/components/lead/bits';
import { RangePicker, useRange } from '@/components/RangePicker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Avatar, EmptyState, Skeleton } from '@/components/ui/misc';
import { useBoot } from '@/hooks/useBoot';
import { useOpenLead } from '@/hooks/useLeads';
import { api } from '@/lib/api';
import { dateOnly, dateTime, money, num, pct, relative } from '@/lib/format';
import { cn } from '@/lib/utils';

interface AgentCall {
  id: string;
  lead_code: string;
  lead_name: string;
  lead_phone: string;
  lead_stage: string;
  outcome: string;
  note: string;
  next_followup_at: string;
  created_at: string;
}

interface AgentData {
  user: { id: string; name: string; email: string; role: string; active: boolean; created_at: string };
  range: { from: string; to: string };
  totals: {
    calls: number;
    contacts: number;
    contactRate: number | null;
    leadsCalled: number;
    assigned: number;
    won: number;
    booked: number;
    notes: number;
    followupsOpen: number;
    followupsOverdue: number;
    lastCallAt: string;
  };
  outcomes: { outcome: string; count: number }[];
  stages: { stage: string; count: number }[];
  days: { date: string; calls: number; contacts: number }[];
  calls: AgentCall[];
  callsTruncated: boolean;
}

const PAGE = 50;
const axis = { stroke: 'var(--chart-axis)', fontSize: 11, tickLine: false, axisLine: false } as const;
const tooltipStyle = { contentStyle: { background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: 12, fontSize: 12, color: 'hsl(var(--popover-foreground))' }, cursor: { fill: 'hsl(var(--muted))', opacity: 0.6 } };

export default function AgentStats() {
  const { id = '' } = useParams();
  const boot = useBoot();
  const { preset, range, setPreset } = useRange();
  const openLead = useOpenLead();
  const [outcomeFilter, setOutcomeFilter] = useState('');
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(PAGE);
  const { data, isLoading, error } = useQuery({
    queryKey: ['agent-stats', id, range.from, range.to],
    queryFn: () => api<AgentData>(`/team/${id}/stats?from=${range.from}&to=${range.to}`),
  });

  const calls = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.calls ?? []).filter(
      (c) => (!outcomeFilter || c.outcome === outcomeFilter) && (!needle || `${c.lead_name} ${c.lead_phone} ${c.note} ${c.lead_code}`.toLowerCase().includes(needle)),
    );
  }, [data, outcomeFilter, q]);

  const stages = useMemo(() => {
    const counts = new Map((data?.stages ?? []).map((s) => [s.stage, s.count]));
    return boot.stages.map((s) => ({ stage: s, count: counts.get(s.id) ?? 0 }));
  }, [boot.stages, data]);

  const maxOutcome = Math.max(1, ...(data?.outcomes ?? []).map((o) => o.count));

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" asChild aria-label="Back to team">
          <Link to="/team">
            <ArrowLeft />
          </Link>
        </Button>
        {data ? (
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={data.user.name} />
            <div className="min-w-0">
              <h1 className="flex items-center gap-2 truncate text-xl font-semibold tracking-tight">
                {data.user.name} {!data.user.active && <Badge variant="secondary">inactive</Badge>}
              </h1>
              <p className="truncate text-xs text-muted-foreground">
                {data.user.email} · {data.user.role}
                {data.totals.lastCallAt && <> · last call {relative(data.totals.lastCallAt)}</>}
              </p>
            </div>
          </div>
        ) : (
          <Skeleton className="h-10 w-48" />
        )}
        <div className="ms-auto">
          <RangePicker preset={preset} onChange={setPreset} />
        </div>
      </header>

      {error && <p className="text-sm text-destructive">{(error as Error).message}</p>}
      {isLoading && <Skeleton className="h-80" />}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Tile label="Calls" value={num(data.totals.calls)} sub={`${num(data.totals.leadsCalled)} leads`} />
            <Tile label="Reached" value={num(data.totals.contacts)} sub={`${pct(data.totals.contactRate)} of calls`} />
            <Tile label="Won" value={num(data.totals.won)} sub={money(data.totals.booked, { compact: true })} />
            <Tile label="Follow-ups open" value={num(data.totals.followupsOpen)} sub={data.totals.followupsOverdue ? `${num(data.totals.followupsOverdue)} overdue` : 'none overdue'} warn={data.totals.followupsOverdue > 0} />
            <Tile label="Assigned leads" value={num(data.totals.assigned)} sub="right now" />
            <Tile label="Notes" value={num(data.totals.notes)} sub="written" />
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">
            {dateOnly(data.range.from)} – {dateOnly(data.range.to)}. “Reached” = every call except no answer and wrong number.
          </p>

          <div className="grid gap-3 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Call results</CardTitle>
                <CardDescription>Tap a result to see those calls below</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {data.outcomes.length === 0 && <p className="text-sm text-muted-foreground">No calls in this period.</p>}
                {data.outcomes.map((o) => {
                  const def = boot.outcome(o.outcome);
                  const color = def?.color ?? '#64748b';
                  const on = outcomeFilter === o.outcome;
                  return (
                    <button
                      key={o.outcome}
                      onClick={() => {
                        setOutcomeFilter(on ? '' : o.outcome);
                        setShown(PAGE);
                      }}
                      className={cn('flex items-center gap-3 rounded-xl px-2 py-1.5 text-start text-sm transition-colors hover:bg-muted', on && 'bg-muted ring-1 ring-primary/40')}
                      aria-pressed={on}
                    >
                      <span className="w-32 shrink-0 truncate">{def?.label ?? o.outcome}</span>
                      <span className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
                        <span className="absolute inset-y-0 start-0 rounded-full" style={{ width: `${(o.count / maxOutcome) * 100}%`, backgroundColor: color }} />
                      </span>
                      <span className="tabular w-16 shrink-0 text-end font-medium">
                        {o.count} <span className="text-xs font-normal text-muted-foreground">{pct(o.count / data.totals.calls, 0)}</span>
                      </span>
                    </button>
                  );
                })}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Their leads by stage</CardTitle>
                <CardDescription>Leads assigned to {data.user.name} right now</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {stages.map(({ stage, count }) => (
                  <div key={stage.id} className="flex items-center gap-2 rounded-xl border p-2.5">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: stage.color }} />
                    <span className="min-w-0 flex-1 truncate text-sm">{stage.name}</span>
                    <span className="tabular font-semibold">{count}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {data.days.length > 1 && (
            <Card>
              <CardHeader>
                <CardTitle>Calls per day</CardTitle>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={data.days} barCategoryGap={2}>
                    <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                    <XAxis dataKey="date" {...axis} tickFormatter={(d) => String(d).slice(5)} minTickGap={16} />
                    <YAxis {...axis} allowDecimals={false} width={28} />
                    <Tooltip {...tooltipStyle} labelFormatter={(d) => dateOnly(String(d))} />
                    <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="contacts" name="Reached" stackId="a" fill="var(--series-1)" />
                    <Bar dataKey="calls" name="Calls" fill="var(--series-2)" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <CardTitle>Call log</CardTitle>
                <CardDescription>
                  {num(calls.length)} of {num(data.calls.length)} calls{data.callsTruncated && ' (latest 1000; pick a shorter period for older ones)'}
                </CardDescription>
              </div>
              {outcomeFilter && (
                <Button variant="secondary" size="sm" onClick={() => setOutcomeFilter('')}>
                  <OutcomeBadge outcome={outcomeFilter} /> <X className="size-3.5" />
                </Button>
              )}
              <div className="relative sm:w-56">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={q} onChange={(e) => {
                    setQ(e.target.value);
                    setShown(PAGE);
                  }} placeholder="Name, phone, note" className="ps-9" aria-label="Search calls" />
              </div>
            </CardHeader>
            <CardContent className="p-0 sm:p-0">
              {calls.length === 0 ? (
                <div className="p-4">
                  <EmptyState icon={PhoneCall} title="No calls" hint="Nothing matches this period or filter." />
                </div>
              ) : (
                <ul className="divide-y">
                  {calls.slice(0, shown).map((c) => (
                    <li key={c.id}>
                      <button onClick={() => openLead(c.lead_code)} className="flex w-full flex-col gap-1.5 px-4 py-3 text-start transition-colors hover:bg-muted/60 sm:flex-row sm:items-start sm:gap-4">
                        <span className="tabular shrink-0 text-xs text-muted-foreground sm:w-32 sm:pt-0.5">{dateTime(c.created_at)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-medium">{c.lead_name || formatPhone(c.lead_phone) || c.lead_code}</span>
                            <OutcomeBadge outcome={c.outcome} />
                            {c.lead_stage && <StageBadge stage={c.lead_stage} />}
                          </span>
                          {c.lead_name && c.lead_phone && <span className="block text-xs text-muted-foreground">{formatPhone(c.lead_phone)}</span>}
                          {c.note && <span className="mt-1 block whitespace-pre-wrap text-sm text-muted-foreground">“{c.note}”</span>}
                        </span>
                        {c.next_followup_at && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                            <CalendarClock className="size-3.5" /> {dateTime(c.next_followup_at)}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {calls.length > shown && (
                <div className="border-t p-3 text-center">
                  <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE)}>
                    Show more ({num(calls.length - shown)} left)
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <Card className="p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="tabular mt-1 text-xl font-semibold tracking-tight">{value}</p>
      {sub && <p className={cn('mt-0.5 text-xs text-muted-foreground', warn && 'font-medium text-destructive')}>{sub}</p>}
    </Card>
  );
}
