import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, Bell, Calculator, CalendarClock, Clock, Copy, ShoppingCart, FileText, History, MapPin, MessageCircle, Pencil, Phone, PhoneCall, Plus, RotateCcw, Ruler, StickyNote, Trash2, Wallet,
} from 'lucide-react';
import { lazy, Suspense, useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Activity, CallLog, Deal, Lead, Message, Note, Payment, Reminder } from '@shared/types';
import { formatPhone } from '@shared/phone';
import { PAYMENT_METHODS } from '@shared/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { Avatar, Skeleton } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useBoot } from '@/hooks/useBoot';
import { useUpdateLead } from '@/hooks/useLeads';
import { api, ApiError } from '@/lib/api';
import { dateTime, money, num, relative } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { FollowupText, OutcomeBadge, SourceIcon, waLink } from './bits';
import { useQuickLog } from './QuickLogContext';
import { useStageDialogs } from './StageDialogs';
import { CalculatorDialog } from '@/components/orders/Calculator';
import { OrderDialog } from '@/components/orders/OrderDialog';
import { QuoteDialog } from '@/components/orders/QuoteDialog';

const ChatPanel = lazy(() => import('@/components/chat/ChatPanel').then((m) => ({ default: m.ChatPanel })));

export interface LeadDetail {
  lead: Lead;
  calls: CallLog[];
  notes: Note[];
  messages: Message[];
  reminders: Reminder[];
  activity: Activity[];
  deals: Deal[];
  payments: Payment[];
}

export function useLeadDetail(code: string) {
  return useQuery({ queryKey: ['lead', code], queryFn: () => api<LeadDetail>(`/leads/${code}`), refetchInterval: 30_000 });
}

export default function LeadDrawer({ code, onClose }: { code: string; onClose: () => void }) {
  const { t } = useI18n();
  const { data, isLoading, error } = useLeadDetail(code);
  const { openQuickLog } = useQuickLog();
  const [tab, setTab] = useState('timeline');

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        side="right"
        className="p-0"
        onKeyDown={(e) => {
          const tag = (e.target as HTMLElement).tagName;
          if (data && e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
            e.preventDefault();
            openQuickLog(data.lead);
          }
        }}
      >
        <DialogTitle className="sr-only">Lead {code}</DialogTitle>
        {isLoading && (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton className="h-12 w-2/3" />
            <Skeleton className="h-28" />
            <Skeleton className="h-64" />
          </div>
        )}
        {error && <p className="p-6 text-sm text-destructive">{error instanceof ApiError ? error.message : t('common.error')}</p>}
        {data && (
          <div className="flex min-h-full flex-col">
            <Header detail={data} onClose={onClose} onChat={() => setTab('chat')} />
            <div className="flex flex-col gap-4 p-4 sm:p-5">
              <Situation detail={data} />
              <Tabs value={tab} onValueChange={setTab}>
                <TabsList className="w-full justify-start">
                  <TabsTrigger value="timeline"><History /> {t('tabs.timeline')}</TabsTrigger>
                  <TabsTrigger value="chat">
                    <MessageCircle /> {t('tabs.chat')}
                    {data.lead.unread > 0 && <span className="rounded-full bg-[#25D366] px-1.5 text-[10px] text-white">{data.lead.unread}</span>}
                  </TabsTrigger>
                  <TabsTrigger value="notes"><StickyNote /> {t('tabs.notes')}</TabsTrigger>
                  <TabsTrigger value="deal"><Wallet /> {t('tabs.deal')}</TabsTrigger>
                  <TabsTrigger value="info"><FileText /> {t('tabs.info')}</TabsTrigger>
                </TabsList>
                <TabsContent value="timeline"><Timeline detail={data} /></TabsContent>
                <TabsContent value="chat">
                  <Suspense fallback={<Skeleton className="h-80" />}>
                    <ChatPanel code={code} className="h-[60dvh]" />
                  </Suspense>
                </TabsContent>
                <TabsContent value="notes"><Notes detail={data} /></TabsContent>
                <TabsContent value="deal"><DealTab detail={data} /></TabsContent>
                <TabsContent value="info"><Info lead={data.lead} /></TabsContent>
              </Tabs>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Header({ detail, onClose, onChat }: { detail: LeadDetail; onClose: () => void; onChat: () => void }) {
  const { t } = useI18n();
  const boot = useBoot();
  const l = detail.lead;
  const { openQuickLog, startCall } = useQuickLog();
  const { requestStage } = useStageDialogs();
  const update = useUpdateLead();
  const hasChat = detail.messages.length > 0;
  const [orderOpen, setOrderOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const lastNote = l.last_note || [...detail.notes].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0]?.body;
  const remove = () => {
    if (!confirm(`Supprimer ${l.full_name || formatPhone(l.phone_e164)} ? Il disparaît du Board, de la liste, de Today et des objectifs.`)) return;
    update.mutate(
      { code: l.code, patch: { archived: true } },
      {
        onSuccess: () => {
          onClose();
          toast.success('Lead supprimé', { action: { label: 'Annuler', onClick: () => update.mutate({ code: l.code, patch: { archived: false } }) }, duration: 8000 });
        },
      },
    );
  };
  return (
    <header className="sticky top-0 z-10 border-b bg-card/95 p-4 backdrop-blur sm:p-5">
      <div className="flex items-start gap-3 pe-8">
        <button onClick={onClose} className="-ms-1 rounded-lg p-1 hover:bg-muted sm:hidden" aria-label="Back">
          <ArrowLeft className="size-5" />
        </button>
        <Avatar name={l.full_name || l.phone_e164} className="size-12 text-sm" />
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 text-xl font-bold leading-tight">
            <button onClick={() => setInfoOpen(true)} className={cn('truncate text-start hover:underline', !l.full_name && 'text-muted-foreground')} title="Modifier">
              {l.full_name || 'Inconnu'}
            </button>
            <button onClick={() => setInfoOpen(true)} className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Modifier le nom" title="Modifier le nom">
              <Pencil className="size-4" />
            </button>
            {!l.full_name && <Badge variant="warning">Nom à demander</Badge>}
            {l.returned_lead && (
              <Badge variant="warning">
                <RotateCcw className="size-3" /> {t('lead.returned')}
              </Badge>
            )}
          </h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-1 text-base">
            <button onClick={() => copyPhone(l.phone_e164)} className="tabular whitespace-nowrap rounded-md font-medium hover:bg-muted" title="Copier le numéro">
              {formatPhone(l.phone_e164)}
            </button>
            <button onClick={() => copyPhone(l.phone_e164)} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Copier le numéro" title="Copier le numéro">
              <Copy className="size-4" />
            </button>
            <span className="text-xs text-muted-foreground">· {l.code}</span>
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <SourceIcon source={l.source} /> {t(`source.${l.source}` as 'source.form')}
            {l.campaign && <>· {l.campaign}</>}
            {l.ad_name && <>· {l.ad_name}</>}
            {l.attribution === 'guessed' && <Badge variant="warning">guessed</Badge>}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={() => setInfoOpen(true)} className={cn('inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-sm font-medium hover:bg-muted', !l.city && 'border-dashed text-muted-foreground')}>
          <MapPin className="size-4 text-primary" /> {l.city || 'Ville ?'}
        </button>
        <button onClick={() => setInfoOpen(true)} className={cn('inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-sm font-medium hover:bg-muted', !l.surface && 'border-dashed text-muted-foreground')}>
          <Ruler className="size-4 text-primary" /> {l.surface ? `${num(l.surface)} m²` : 'Surface ?'}
        </button>
        {l.service_interest && <span className="inline-flex items-center rounded-xl border px-3 py-1.5 text-sm">{l.service_interest}</span>}
        <button onClick={() => setInfoOpen(true)} className="rounded-xl p-1.5 text-muted-foreground hover:bg-muted" aria-label="Modifier les infos" title="Modifier les infos">
          <Pencil className="size-4" />
        </button>
      </div>
      {lastNote && (
        <p className="mt-2 flex items-start gap-2 rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
          <StickyNote className="mt-0.5 size-4 shrink-0" /> <span className="line-clamp-3">{lastNote}</span>
        </p>
      )}
      <div className="mt-3 grid grid-cols-3 gap-2">
        <Button asChild variant="outline" size="lg">
          <a href={`tel:${l.phone_e164}`} onClick={() => startCall(l)}>
            <Phone /> {t('lead.call')}
          </a>
        </Button>
        {hasChat || (l.source === 'whatsapp' && l.attribution !== 'manual') ? (
          <Button variant="whatsapp" size="lg" onClick={onChat}>
            <MessageCircle /> {t('lead.whatsapp')}
          </Button>
        ) : (
          <Button asChild variant="whatsapp" size="lg">
            <a href={waLink(l.phone_e164)} target="_blank" rel="noreferrer">
              <MessageCircle /> {t('lead.whatsapp')}
            </a>
          </Button>
        )}
        <Button size="lg" onClick={() => openQuickLog(l)} title="C">
          <PhoneCall /> {t('lead.logCall')}
        </Button>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <Button variant="outline" className="px-2" onClick={() => setOrderOpen(true)}>
          <ShoppingCart /> Commande
        </Button>
        <Button variant="outline" className="px-2" onClick={() => setQuoteOpen(true)}>
          <FileText /> Devis
        </Button>
        <Button variant="outline" className="px-2" onClick={() => setCalcOpen(true)}>
          <Calculator /> Calcul
        </Button>
      </div>
      {orderOpen && <OrderDialog lead={l} onClose={() => setOrderOpen(false)} />}
      {quoteOpen && <QuoteDialog lead={l} onClose={() => setQuoteOpen(false)} />}
      {infoOpen && <InfoDialog lead={l} onClose={() => setInfoOpen(false)} />}
      <CalculatorDialog open={calcOpen} onClose={() => setCalcOpen(false)} quoteLead={l} />
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Select value={l.stage} onChange={(e) => requestStage(l, e.target.value)} aria-label={t('lead.stage')}>
          {boot.stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select
          value={l.assigned_to}
          onChange={(e) => update.mutate({ code: l.code, patch: { assigned_to: e.target.value }, expected: l.updated_at })}
          aria-label={t('lead.assignee')}
          disabled={!boot.isAdmin && l.assigned_to === boot.user.id}
        >
          <option value="">{t('common.unassigned')}</option>
          {boot.users
            .filter((u) => boot.isAdmin || u.id === boot.user.id || u.id === l.assigned_to)
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
        </Select>
        <div className={cn('flex h-10 items-center rounded-xl border px-3 text-sm', boot.isAdmin ? 'sm:col-span-1' : 'col-span-2 sm:col-span-1')}>
          <span className="text-muted-foreground">{t('lead.dealValue')}:</span>&nbsp;<span className="tabular font-semibold">{l.deal_value ? money(l.deal_value) : '–'}</span>
        </div>
        {boot.isAdmin && (
          <Button variant="outline" className="text-destructive hover:bg-destructive/10 sm:col-span-3 sm:justify-self-end" onClick={remove}>
            <Trash2 /> Supprimer le lead
          </Button>
        )}
      </div>
    </header>
  );
}

function Situation({ detail }: { detail: LeadDetail }) {
  const { t } = useI18n();
  const l = detail.lead;
  const overdue = l.next_followup_at && new Date(l.next_followup_at).getTime() < Date.now();
  return (
    <section aria-label={t('lead.situation')} className={cn('rounded-2xl border-2 p-4', overdue ? 'border-destructive/40 bg-destructive/5' : 'border-primary/30 bg-accent/40')}>
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('lead.situation')}</h3>
      {l.call_attempts === 0 ? (
        <p className="flex items-center gap-2 font-medium">
          <PhoneCall className="size-4 text-primary" /> {t('lead.notCalled')} · {relative(l.created_at)}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Fact label={t('lead.lastOutcome')}>
            <OutcomeBadge outcome={l.last_outcome} />
          </Fact>
          <Fact label={t('lead.attempts')}>
            <span className="tabular text-lg font-semibold">{l.call_attempts}</span>
          </Fact>
          <Fact label={t('lead.lastCall')}>
            <span className="text-sm">{relative(l.last_call_at)}</span>
          </Fact>
          <Fact label={t('lead.nextFollowup')}>
            {l.next_followup_at ? (
              <span className="flex flex-col">
                <FollowupText iso={l.next_followup_at} className="text-sm" />
                <span className="text-[11px] text-muted-foreground">{dateTime(l.next_followup_at)}</span>
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">{t('lead.noFollowup')}</span>
            )}
          </Fact>
        </div>
      )}
      {l.stage === 'lost' && l.lost_reason && (
        <p className="mt-2 text-sm text-destructive">
          {t('lead.lostReason')}: {l.lost_reason.replace(/_/g, ' ')}
        </p>
      )}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

interface Item {
  id: string;
  at: string;
  icon: typeof Phone;
  tone: string;
  title: React.ReactNode;
  body?: string;
  who?: string;
}

function Timeline({ detail }: { detail: LeadDetail }) {
  const boot = useBoot();
  const items = useMemo(() => {
    const out: Item[] = [];
    for (const c of detail.calls) {
      out.push({ id: c.id, at: c.created_at, icon: PhoneCall, tone: 'text-primary', title: <span className="flex items-center gap-1.5">Call · <OutcomeBadge outcome={c.outcome} /></span>, body: c.note, who: c.user_id });
    }
    for (const n of detail.notes) out.push({ id: n.id, at: n.created_at, icon: StickyNote, tone: 'text-amber-500', title: 'Note', body: n.body, who: n.user_id });
    for (const m of detail.messages) {
      out.push({ id: m.wa_message_id, at: m.created_at, icon: MessageCircle, tone: 'text-[#25D366]', title: m.direction === 'in' ? 'WhatsApp received' : 'WhatsApp sent', body: m.body || `[${m.type}]`, who: m.sent_by });
    }
    for (const a of detail.activity) {
      const d = (a.data ?? {}) as Record<string, string>;
      const title =
        a.kind === 'created' ? `Lead created (${d.source ?? ''})`
        : a.kind === 'returned' ? `Came back via ${d.source ?? ''}`
        : a.kind === 'stage_changed' ? `Stage: ${boot.stage(d.from)?.name ?? d.from} → ${boot.stage(d.to)?.name ?? d.to}${d.lost_reason ? ` (${d.lost_reason.replace(/_/g, ' ')})` : ''}`
        : a.kind === 'assigned' ? `Assigned to ${boot.userName(d.to) || 'nobody'}`
        : a.kind === 'deal_created' ? `Deal created · ${money(Number(d.amount))}`
        : a.kind;
      out.push({ id: a.id, at: a.created_at, icon: History, tone: 'text-muted-foreground', title, who: a.user_id });
    }
    for (const r of detail.reminders) {
      if (r.status !== 'open') continue;
      out.push({ id: r.id, at: r.due_at, icon: Bell, tone: 'text-violet-500', title: `Reminder (${r.kind.replace(/_/g, ' ')}) due ${relative(r.due_at)}`, body: r.note });
    }
    return out.sort((a, b) => (a.at < b.at ? 1 : -1));
  }, [detail, boot]);

  return (
    <ol className="relative flex flex-col gap-4 border-s ps-5">
      {items.map((i) => (
        <li key={i.id} className="relative">
          <span className={cn('absolute -start-[29px] top-0.5 flex size-6 items-center justify-center rounded-full border bg-card', i.tone)}>
            <i.icon className="size-3.5" />
          </span>
          <div className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
            {i.title}
            <span className="text-xs font-normal text-muted-foreground" title={dateTime(i.at)}>
              {relative(i.at)}
              {i.who && boot.userName(i.who) ? ` · ${boot.userName(i.who)}` : ''}
            </span>
          </div>
          {i.body && <p className="mt-0.5 whitespace-pre-wrap text-sm text-muted-foreground">{i.body}</p>}
        </li>
      ))}
    </ol>
  );
}

function Notes({ detail }: { detail: LeadDetail }) {
  const boot = useBoot();
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const add = useMutation({
    mutationFn: () => api(`/leads/${detail.lead.code}/notes`, { body: { body } }),
    onSuccess: () => {
      setBody('');
      qc.invalidateQueries({ queryKey: ['lead', detail.lead.code] });
      qc.invalidateQueries({ queryKey: ['leads'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed'),
  });
  const notes = [...detail.notes].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return (
    <div className="flex flex-col gap-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (body.trim()) add.mutate();
        }}
        className="flex flex-col gap-2"
      >
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add a note…" rows={3} aria-label="New note" />
        <Button type="submit" className="self-end" disabled={!body.trim() || add.isPending}>
          <Plus /> Add note
        </Button>
      </form>
      {notes.map((n) => (
        <div key={n.id} className="rounded-2xl border bg-card p-3">
          <p className="whitespace-pre-wrap text-sm">{n.body}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {boot.userName(n.user_id) || 'System'} · {dateTime(n.created_at)}
          </p>
        </div>
      ))}
    </div>
  );
}

function DealTab({ detail }: { detail: LeadDetail }) {
  const { t } = useI18n();
  const boot = useBoot();
  const { openWon } = useStageDialogs();
  const qc = useQueryClient();
  const [payFor, setPayFor] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const addPayment = useMutation({
    mutationFn: () => api('/payments', { body: { deal_id: payFor, amount: Number(amount), method } }),
    onSuccess: () => {
      setPayFor(null);
      setAmount('');
      toast.success('Payment added');
      qc.invalidateQueries({ queryKey: ['lead', detail.lead.code] });
      qc.invalidateQueries({ queryKey: ['finance'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed'),
  });

  return (
    <div className="flex flex-col gap-3">
      {detail.deals.length === 0 && <p className="text-sm text-muted-foreground">No deal yet.</p>}
      {detail.deals.map((d) => {
        const paid = detail.payments.filter((p) => p.deal_id === d.id).reduce((s, p) => s + p.amount, 0);
        return (
          <div key={d.id} className="rounded-2xl border bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-medium">{d.title}</p>
                <p className="text-xs text-muted-foreground">
                  <Badge variant={d.status === 'won' ? 'default' : 'secondary'}>{d.status}</Badge> {dateTime(d.won_at || d.created_at)}
                </p>
              </div>
              <p className="tabular text-xl font-semibold">{money(d.amount)}</p>
            </div>
            {boot.isAdmin && (
              <>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, d.amount ? (paid / d.amount) * 100 : 0)}%` }} />
                </div>
                <p className="mt-1 flex justify-between text-xs text-muted-foreground">
                  <span>{t('finance.paid')}: {money(paid)}</span>
                  <span>{t('finance.balance')}: {money(Math.max(0, d.amount - paid))}</span>
                </p>
                <ul className="mt-2 flex flex-col gap-1 text-xs">
                  {detail.payments.filter((p) => p.deal_id === d.id).map((p) => (
                    <li key={p.id} className="flex justify-between rounded-lg bg-muted/60 px-2 py-1">
                      <span>{dateTime(p.paid_at)} · {p.method}</span>
                      <span className="tabular font-medium">{money(p.amount)}</span>
                    </li>
                  ))}
                </ul>
                {payFor === d.id ? (
                  <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); addPayment.mutate(); }}>
                    <Input type="number" min={1} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={t('finance.amount')} autoFocus />
                    <Select value={method} onChange={(e) => setMethod(e.target.value)} className="w-32">
                      {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                    </Select>
                    <Button type="submit" disabled={!amount || addPayment.isPending}>{t('common.add')}</Button>
                  </form>
                ) : (
                  <Button variant="outline" size="sm" className="mt-2" onClick={() => setPayFor(d.id)}>
                    <Plus /> {t('finance.addPayment')}
                  </Button>
                )}
              </>
            )}
          </div>
        );
      })}
      <Button variant="outline" onClick={() => openWon(detail.lead)}>
        <Plus /> {t('finance.newDeal')}
      </Button>
    </div>
  );
}

function Info({ lead }: { lead: Lead }) {
  const { t } = useI18n();
  const update = useUpdateLead();
  const [form, setForm] = useState({ full_name: lead.full_name, email: lead.email, city: lead.city, service_interest: lead.service_interest });
  const [surface, setSurface] = useState(lead.surface ? String(lead.surface) : '');
  const surfaceN = Number(surface.replace(',', '.')) || 0;
  const dirty = Object.entries(form).some(([k, v]) => lead[k as keyof Lead] !== v) || surfaceN !== (lead.surface || 0);
  const rows: [string, string][] = [
    ['Code', lead.code], [t('lead.source'), lead.source], [t('lead.attribution'), lead.attribution], [t('lead.campaign'), lead.campaign],
    ['utm_source', lead.utm_source], ['utm_medium', lead.utm_medium], ['utm_campaign', lead.utm_campaign], ['utm_content', lead.utm_content],
    ['utm_term', lead.utm_term], [t('lead.ad'), lead.ad_name], ['fbclid', lead.fbclid], ['fbp', lead.fbp], ['fbc', lead.fbc],
    ['Landing page', lead.landing_page], ['Referrer', lead.referrer], ['First message', dateTime(lead.first_message_at)],
    [t('lead.created'), dateTime(lead.created_at)], ['Updated', dateTime(lead.updated_at)],
  ];
  return (
    <div className="flex flex-col gap-4">
      <form
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          update.mutate({ code: lead.code, patch: { ...form, surface: surfaceN }, expected: lead.updated_at }, { onSuccess: () => toast.success(t('common.saved')) });
        }}
      >
        {(['full_name', 'email', 'city', 'service_interest'] as const).map((k) => (
          <div key={k} className="flex flex-col gap-1.5">
            <Label htmlFor={`info-${k}`}>{k === 'full_name' ? t('lead.name') : k === 'email' ? t('lead.email') : k === 'city' ? t('lead.city') : t('lead.service')}</Label>
            <Input id={`info-${k}`} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />
          </div>
        ))}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="info-surface">Surface (m²)</Label>
          <Input id="info-surface" inputMode="decimal" value={surface} onChange={(e) => setSurface(e.target.value)} />
        </div>
        <Button type="submit" disabled={!dirty || update.isPending} className="sm:col-span-2 sm:justify-self-end">
          {t('common.save')}
        </Button>
      </form>
      <div>
        <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase text-muted-foreground">
          <Clock className="size-3.5" /> {t('lead.tracking')}
        </h4>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-2xl border p-3 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="break-all">{v || '–'}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        <CalendarClock className="size-3.5" /> {lead.archived ? 'Archived' : ''}
      </p>
    </div>
  );
}

function copyPhone(phone: string) {
  const text = formatPhone(phone);
  navigator.clipboard
    ?.writeText(phone)
    .then(() => toast.success(`Numéro copié : ${text}`))
    .catch(() => toast.error('Copie impossible'));
}

/** Quick edit of the important facts shown at the top of the card. */
function InfoDialog({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const update = useUpdateLead();
  const [name, setName] = useState(lead.full_name);
  const [city, setCity] = useState(lead.city);
  const [surface, setSurface] = useState(lead.surface ? String(lead.surface) : '');
  const [service, setService] = useState(lead.service_interest);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>Infos client</DialogTitle>
        <form
          className="mt-3 grid grid-cols-2 gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            update.mutate(
              { code: lead.code, patch: { full_name: name.trim(), city: city.trim(), surface: Number(surface.replace(',', '.')) || 0, service_interest: service.trim() } },
              { onSuccess: () => { toast.success('Enregistré'); onClose(); } },
            );
          }}
        >
          <div className="col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="ii-name">Nom</Label>
            <Input id="ii-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ii-city">Ville</Label>
            <Input id="ii-city" value={city} onChange={(e) => setCity(e.target.value)} maxLength={80} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ii-surface">Surface (m²)</Label>
            <Input id="ii-surface" inputMode="decimal" value={surface} onChange={(e) => setSurface(e.target.value)} />
          </div>
          <div className="col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="ii-service">Besoin / produit</Label>
            <Input id="ii-service" value={service} onChange={(e) => setService(e.target.value)} maxLength={200} />
          </div>
          <div className="col-span-2 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Annuler</Button>
            <Button type="submit" disabled={update.isPending}>Enregistrer</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
