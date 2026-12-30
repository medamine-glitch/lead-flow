import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Copy, Download, ExternalLink, RefreshCw, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { DEFAULT_GOALS, DEFAULT_QUOTE, type GoalSettings, type Outcome, type QuoteSettings, type Settings as S, type Stage } from '@shared/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useBoot } from '@/hooks/useBoot';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

interface SettingsData {
  settings: S;
  stages: Stage[];
  outcomes: Outcome[];
  publicApiKey: string;
  origin: string;
  integrations: {
    sheets: { driver: string; sheetUrl: string };
    whatsapp: { configured: boolean; webhookUrl: string; verifyTokenSet: boolean; appSecretSet: boolean };
    push: { configured: boolean };
    capi: { configured: boolean; enabled: boolean };
    metaAds: { configured: boolean; accountId: string };
    retryQueue: number;
  };
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function useSave() {
  const qc = useQueryClient();
  const { t } = useI18n();
  return useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: 'PATCH' | 'PUT' | 'POST'; body?: unknown }) => api(path, { method, body }),
    onSuccess: () => {
      toast.success(t('common.saved'));
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['me'] });
      qc.invalidateQueries({ queryKey: ['goals'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? `${e.message}` : 'Failed'),
  });
}

export default function Settings() {
  const { t } = useI18n();
  const { data, isLoading } = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsData>('/settings') });
  if (isLoading || !data) return <Skeleton className="h-96" />;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">{t('nav.settings')}</h1>
      <Tabs defaultValue="general">
        <TabsList className="w-full justify-start">
          <TabsTrigger value="general">{t('settings.general')}</TabsTrigger>
          <TabsTrigger value="reminders">{t('settings.reminders')}</TabsTrigger>
          <TabsTrigger value="goals">Objectifs</TabsTrigger>
          <TabsTrigger value="quote">Devis</TabsTrigger>
          <TabsTrigger value="wa-welcome">WhatsApp auto</TabsTrigger>
          <TabsTrigger value="stages">{t('settings.stages')}</TabsTrigger>
          <TabsTrigger value="outcomes">{t('settings.outcomes')}</TabsTrigger>
          <TabsTrigger value="integrations">{t('settings.integrations')}</TabsTrigger>
          <TabsTrigger value="website">{t('settings.website')}</TabsTrigger>
          <TabsTrigger value="backup">{t('settings.backup')}</TabsTrigger>
        </TabsList>
        <TabsContent value="general"><General data={data} /></TabsContent>
        <TabsContent value="reminders"><ReminderRules data={data} /></TabsContent>
        <TabsContent value="goals"><GoalsEditor data={data} /></TabsContent>
        <TabsContent value="quote"><QuoteEditor data={data} /></TabsContent>
        <TabsContent value="wa-welcome"><WaWelcomeEditor data={data} /></TabsContent>
        <TabsContent value="stages"><StagesEditor stages={data.stages} /></TabsContent>
        <TabsContent value="outcomes"><OutcomesEditor outcomes={data.outcomes} /></TabsContent>
        <TabsContent value="integrations"><Integrations data={data} /></TabsContent>
        <TabsContent value="website"><Website data={data} /></TabsContent>
        <TabsContent value="backup"><Backup data={data} /></TabsContent>
      </Tabs>
    </div>
  );
}

function Field({ label, children, hint, className }: { label: string; children: React.ReactNode; hint?: string; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 text-sm">
      {label}
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors', checked ? 'bg-primary' : 'bg-muted-foreground/30')}>
        <span className={cn('absolute top-0.5 size-5 rounded-full bg-white shadow transition-all', checked ? 'start-[22px]' : 'start-0.5')} />
      </button>
    </label>
  );
}

function General({ data }: { data: SettingsData }) {
  const boot = useBoot();
  const save = useSave();
  const [s, setS] = useState(data.settings);
  useEffect(() => setS(data.settings), [data.settings]);
  const submit = () =>
    save.mutate({
      path: '/settings',
      method: 'PATCH',
      body: {
        count_form_leads: s.count_form_leads, agents_see_all: s.agents_see_all, round_robin: s.round_robin, default_assignee: s.default_assignee, timezone: s.timezone, currency: s.currency,
        working_hours: s.working_hours, quiet_hours: s.quiet_hours, daily_summary_time: s.daily_summary_time, whatsapp_prefill: s.whatsapp_prefill,
        whatsapp_display_number: s.whatsapp_display_number, quick_replies: s.quick_replies.filter(Boolean),
      },
    });
  return (
    <Card>
      <CardContent className="grid gap-4 pt-5 sm:grid-cols-2">
        <Toggle label="Count form submissions as leads" checked={s.count_form_leads} onChange={(v) => setS({ ...s, count_form_leads: v })} />
        <Toggle label="Agents see all leads, follow-ups and chats (and get every reminder)" checked={s.agents_see_all} onChange={(v) => setS({ ...s, agents_see_all: v })} />
        <Toggle label="Round-robin assignment" checked={s.round_robin} onChange={(v) => setS({ ...s, round_robin: v })} />
        <Field label="Default assignee (when round-robin is off)">
          <Select value={s.default_assignee} onChange={(e) => setS({ ...s, default_assignee: e.target.value })}>
            <option value="">Unassigned</option>
            {boot.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Timezone"><Input value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })} /></Field>
          <Field label="Currency"><Input value={s.currency} maxLength={3} onChange={(e) => setS({ ...s, currency: e.target.value.toUpperCase() })} /></Field>
        </div>
        <Field label="Working hours">
          <div className="flex items-center gap-2">
            <Input type="time" value={s.working_hours.start} onChange={(e) => setS({ ...s, working_hours: { ...s.working_hours, start: e.target.value } })} />
            –
            <Input type="time" value={s.working_hours.end} onChange={(e) => setS({ ...s, working_hours: { ...s.working_hours, end: e.target.value } })} />
          </div>
          <div className="flex flex-wrap gap-1">
            {DAYS.map((d, i) => {
              const on = s.working_hours.days.includes(i);
              return (
                <button type="button" key={d} onClick={() => setS({ ...s, working_hours: { ...s.working_hours, days: on ? s.working_hours.days.filter((x) => x !== i) : [...s.working_hours.days, i].sort() } })} className={cn('rounded-lg border px-2 py-1 text-xs', on && 'border-primary bg-accent')}>
                  {d}
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="Quiet hours (no push)">
          <div className="flex items-center gap-2">
            <Input type="time" value={s.quiet_hours.start} onChange={(e) => setS({ ...s, quiet_hours: { ...s.quiet_hours, start: e.target.value } })} />
            –
            <Input type="time" value={s.quiet_hours.end} onChange={(e) => setS({ ...s, quiet_hours: { ...s.quiet_hours, end: e.target.value } })} />
          </div>
        </Field>
        <Field label="Morning summary at"><Input type="time" value={s.daily_summary_time} onChange={(e) => setS({ ...s, daily_summary_time: e.target.value })} /></Field>
        <Field label="WhatsApp number (international, digits)" hint="Used by the website button: wa.me/<number>"><Input value={s.whatsapp_display_number} onChange={(e) => setS({ ...s, whatsapp_display_number: e.target.value.replace(/\D/g, '') })} placeholder="2126XXXXXXXX" /></Field>
        <Field label="Pre-filled WhatsApp message" hint="[#CODE] is replaced by the tracking code" className="sm:col-span-2"><Input value={s.whatsapp_prefill} onChange={(e) => setS({ ...s, whatsapp_prefill: e.target.value })} /></Field>
        <Field label="Quick replies (one per line)" className="sm:col-span-2">
          <Textarea rows={4} value={s.quick_replies.join('\n')} onChange={(e) => setS({ ...s, quick_replies: e.target.value.split('\n') })} />
        </Field>
        <Button className="sm:col-span-2 sm:justify-self-end" onClick={submit} disabled={save.isPending}>Save</Button>
      </CardContent>
    </Card>
  );
}

function ReminderRules({ data }: { data: SettingsData }) {
  const save = useSave();
  const [r, setR] = useState(data.settings.reminder_rules);
  const n = (k: keyof typeof r, label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input type="number" min={0} value={String(r[k])} onChange={(e) => setR({ ...r, [k]: Number(e.target.value) })} />
    </Field>
  );
  return (
    <Card>
      <CardContent className="grid gap-4 pt-5 sm:grid-cols-2">
        <Field label="No answer: retry after (days, comma separated)" hint="Attempt 1 → +1 day, attempt 2 → +2 days…">
          <Input value={r.no_answer_retry_days.join(', ')} onChange={(e) => setR({ ...r, no_answer_retry_days: e.target.value.split(',').map((x) => Number(x.trim())).filter((x) => !Number.isNaN(x)) })} />
        </Field>
        {n('max_attempts', 'Max attempts before asking “keep trying or Lost?”')}
        {n('interested_days', 'Interested → follow up after (days)')}
        {n('thinking_days', 'Thinking → follow up after (days)')}
        {n('price_too_high_days', 'Price too high → follow up after (days)')}
        {n('uncalled_new_agent_minutes', 'New lead not called: alert assignee after (min)')}
        {n('uncalled_new_admin_minutes', 'New lead not called: alert admin after (min)')}
        <p className="text-xs text-muted-foreground sm:col-span-2">“Call back later” uses the exact date chosen. Times are moved into working hours automatically.</p>
        <Button className="sm:col-span-2 sm:justify-self-end" onClick={() => save.mutate({ path: '/settings', method: 'PATCH', body: { reminder_rules: r } })}>Save</Button>
      </CardContent>
    </Card>
  );
}

function StagesEditor({ stages }: { stages: Stage[] }) {
  const save = useSave();
  const [list, setList] = useState(stages);
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 pt-5">
        {list.map((s, i) => (
          <div key={s.id} className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-2">
            <input type="color" value={s.color} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} className="size-9 rounded-lg" aria-label="Color" />
            <Input value={s.name} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <span className="w-12 text-xs text-muted-foreground">{s.kind}</span>
            <Input type="number" className="w-20" value={s.order} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, order: Number(e.target.value) } : x)))} aria-label="Order" />
          </div>
        ))}
        <Button
          variant="outline"
          className="self-start"
          onClick={() => {
            const id = prompt('Stage id (lowercase, e.g. "appointment")')?.trim();
            if (id && /^[a-z0-9_]{2,40}$/.test(id)) setList([...list, { id, name: id, order: list.length + 1, color: '#64748b', kind: 'open' }]);
          }}
        >
          Add stage
        </Button>
        <p className="text-xs text-muted-foreground">Stages are never deleted (leads may use them). Ids are stable; names, colors and order are editable.</p>
        <Button className="self-end" onClick={() => save.mutate({ path: '/settings/stages', method: 'PUT', body: list })}>Save</Button>
      </CardContent>
    </Card>
  );
}

function OutcomesEditor({ outcomes }: { outcomes: Outcome[] }) {
  const save = useSave();
  const [list, setList] = useState(outcomes);
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 pt-5">
        {list.map((o, i) => (
          <div key={o.id} className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-2">
            <input type="color" value={o.color} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} className="size-9 rounded-lg" aria-label="Color" />
            <Input value={o.label} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            <Input type="number" className="w-20" value={o.order} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, order: Number(e.target.value) } : x)))} aria-label="Order" />
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={o.active} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, active: e.target.checked } : x)))} /> active
            </label>
          </div>
        ))}
        <Button
          variant="outline"
          className="self-start"
          onClick={() => {
            const id = prompt('Outcome id (lowercase, e.g. "booked_visit")')?.trim();
            if (id && /^[a-z0-9_]{2,40}$/.test(id)) setList([...list, { id, label: id, color: '#64748b', order: list.length + 1, active: true }]);
          }}
        >
          Add outcome
        </Button>
        <p className="text-xs text-muted-foreground">Built-in outcomes drive the reminder and stage rules. Custom outcomes schedule a follow-up after 1 day.</p>
        <Button className="self-end" onClick={() => save.mutate({ path: '/settings/outcomes', method: 'PUT', body: list })}>Save</Button>
      </CardContent>
    </Card>
  );
}

/** Shrinks an uploaded logo so it fits in one settings cell (max ~45 KB as text). */
async function logoDataUrl(file: File): Promise<string> {
  const img = await createImageBitmap(file);
  for (const max of [420, 320, 240, 180]) {
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * k);
    canvas.height = Math.round(img.height * k);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', 0.85);
    if (url.length < 45000) return url;
  }
  throw new Error('logo trop lourd');
}

/** A product photo for WhatsApp: JPEG, at most 1600 px, small enough to send fast. */
async function photoDataUrl(file: File): Promise<string> {
  const img = await createImageBitmap(file);
  for (const [max, q] of [[1600, 0.85], [1280, 0.8], [1024, 0.75]] as const) {
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * k);
    canvas.height = Math.round(img.height * k);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', q);
    if (url.length < 1_400_000) return url;
  }
  throw new Error('photo trop lourde');
}

function WaWelcomeEditor({ data }: { data: SettingsData }) {
  const save = useSave();
  const [w, setW] = useState(data.settings.wa_welcome);
  const [busy, setBusy] = useState(false);
  useEffect(() => setW(data.settings.wa_welcome), [data.settings.wa_welcome]);
  const qc = useQueryClient();
  type Last = { at: string; who: string; result: string } | null;
  const last = useQuery({ queryKey: ['wa-welcome'], queryFn: () => api<{ last: Last }>('/settings/wa-welcome'), refetchInterval: 15_000 });
  const [testPhone, setTestPhone] = useState('');
  const test = useMutation({
    mutationFn: () => api<{ sent: number; last: Last }>('/settings/wa-welcome-test', { body: { phone: testPhone } }),
    onSuccess: (r) => {
      qc.setQueryData(['wa-welcome'], { last: r.last });
      if (r.sent) toast.success(`Envoyé (${r.sent} message(s))`);
      else toast.error(r.last?.result ?? 'Rien envoyé');
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
  });
  const wa = data.integrations.whatsapp.configured;
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const urls: string[] = [];
      for (const f of [...files].slice(0, 10 - w.images.length)) {
        const { url } = await api<{ url: string }>('/settings/wa-images', { body: { data: await photoDataUrl(f) } });
        urls.push(url);
      }
      setW((s) => ({ ...s, images: [...s.images, ...urls] }));
      toast.success(`${urls.length} photo(s) ajoutée(s) : cliquez sur Enregistrer`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Échec');
    } finally {
      setBusy(false);
    }
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= w.images.length) return;
    const images = [...w.images];
    [images[i], images[j]] = [images[j], images[i]];
    setW({ ...w, images });
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Message automatique WhatsApp</CardTitle>
        <CardDescription>
          Quand un client vous écrit sur WhatsApp (pub ou direct) pour la première fois, ou après {w.repeat_days} jours sans message, il reçoit
          automatiquement ce message puis les photos. Gratuit (c'est le client qui écrit en premier). Les revendeurs ne le reçoivent pas.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!wa && <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">WhatsApp n'est pas connecté : rien ne sera envoyé.</p>}
        <Toggle label="Activer la réponse automatique" checked={w.enabled} onChange={(v) => setW({ ...w, enabled: v })} />
        <Field label="Message" hint="{nom} est remplacé par le prénom du client (ou retiré s'il est inconnu). Le message part en premier, puis les photos dans l'ordre.">
          <Textarea rows={6} maxLength={1000} value={w.message} onChange={(e) => setW({ ...w, message: e.target.value })} />
        </Field>
        <Field label={`Photos (${w.images.length}/10)`}>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {w.images.map((src, i) => (
              <div key={src} className="group relative overflow-hidden rounded-xl border">
                <img src={src} alt="" className="aspect-square w-full object-cover" />
                <span className="absolute start-1 top-1 rounded bg-black/60 px-1.5 text-xs text-white">{i + 1}</span>
                <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/50 p-1">
                  <button type="button" className="px-1 text-white" onClick={() => move(i, -1)} aria-label="Avant">←</button>
                  <button type="button" className="px-1 text-xs text-red-200" onClick={() => setW({ ...w, images: w.images.filter((x) => x !== src) })}>Retirer</button>
                  <button type="button" className="px-1 text-white" onClick={() => move(i, 1)} aria-label="Après">→</button>
                </div>
              </div>
            ))}
            {w.images.length < 10 && (
              <label className={cn('flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed text-xs text-muted-foreground hover:bg-muted', busy && 'pointer-events-none opacity-60')}>
                <span className="text-2xl">+</span>
                {busy ? 'Envoi…' : 'Ajouter'}
                <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
              </label>
            )}
          </div>
        </Field>
        <Field label="Renvoyer l'accueil après (jours sans aucun message)">
          <Input type="number" min={1} max={365} className="w-32" value={String(w.repeat_days)} onChange={(e) => setW({ ...w, repeat_days: Math.max(1, Number(e.target.value) || 7) })} />
        </Field>
        <Button className="self-end" disabled={save.isPending || busy} onClick={() => save.mutate({ path: '/settings', method: 'PATCH', body: { wa_welcome: w } })}>
          Enregistrer
        </Button>
        <div className="flex flex-col gap-2 rounded-xl border bg-muted/40 p-3 text-sm">
          <span className="font-medium">Dernière réponse automatique</span>
          {last.data?.last ? (
            <p>
              <span className="text-muted-foreground">{new Date(last.data.last.at).toLocaleString('fr-FR')} · {last.data.last.who} : </span>
              {last.data.last.result}
            </p>
          ) : (
            <p className="text-muted-foreground">Aucune pour l'instant.</p>
          )}
          <span className="mt-1 font-medium">Tester</span>
          <p className="text-xs text-muted-foreground">
            Envoyez d'abord un message au numéro WhatsApp de l'entreprise depuis votre téléphone, puis tapez ce numéro ici : l'accueil part tout de suite
            (sans la règle des {w.repeat_days} jours). Enregistrez avant de tester.
          </p>
          <div className="flex gap-2">
            <Input value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="06XXXXXXXX" inputMode="tel" className="max-w-48" />
            <Button variant="outline" disabled={!testPhone.trim() || test.isPending} onClick={() => test.mutate()}>
              {test.isPending ? 'Envoi…' : 'Envoyer le test'}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function QuoteEditor({ data }: { data: SettingsData }) {
  const save = useSave();
  const [q, setQ] = useState<QuoteSettings>({ ...DEFAULT_QUOTE, ...data.settings.quote });
  const [next, setNext] = useState(String((data.settings.quote_seq || 0) + 1));
  useEffect(() => {
    setQ({ ...DEFAULT_QUOTE, ...data.settings.quote });
    setNext(String((data.settings.quote_seq || 0) + 1));
  }, [data.settings.quote, data.settings.quote_seq]);
  const n = (v: string) => Number(v.replace(',', '.')) || 0;
  const txt = (k: keyof QuoteSettings) => (e: { target: { value: string } }) => setQ({ ...q, [k]: e.target.value });
  const price = (k: keyof QuoteSettings) => ({ inputMode: 'decimal' as const, value: q[k] ? String(q[k]) : '', onChange: (e: { target: { value: string } }) => setQ({ ...q, [k]: n(e.target.value) }) });
  const submit = () => save.mutate({ path: '/settings', method: 'PATCH', body: { quote: q, quote_seq: Math.max(0, Math.round(n(next)) - 1) } });
  const preview = async () => {
    const { buildQuotePdf } = await import('@/components/orders/quotePdf');
    const blob = await buildQuotePdf({
      number: `${next}-${new Date().getFullYear()}`,
      date: new Date().toISOString().slice(0, 10),
      client: { name: 'Client exemple', phone: '+212 600 000 000', city: 'Casablanca', address: '' },
      lines: [
        { desc: `${q.product_desc}\nSoit 96 m²`, qty: 600, unit: 'Dalle', price: q.price_tile || 22.08 },
        { desc: 'Installation (pose)', qty: 96, unit: 'm²', price: q.pose_price_m2 || 15 },
        { desc: 'Frais de Livraison', qty: 1, unit: 'U', price: q.delivery_price || 500 },
      ],
      mode: 'TTC',
      tvaRate: q.tva_rate,
      note: '',
      company: q,
    });
    window.open(URL.createObjectURL(blob), '_blank');
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Devis</CardTitle>
        <CardDescription>Informations imprimées sur les devis PDF, et prix HT proposés par défaut (l'agent peut les changer sur chaque devis).</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <Field label="Nom de la société"><Input value={q.company} onChange={txt('company')} /></Field>
        <Field label="Ville"><Input value={q.city} onChange={txt('city')} /></Field>
        <Field label="Adresse" className="sm:col-span-2"><Input value={q.address} onChange={txt('address')} /></Field>
        <Field label="Mentions légales (ICE, RC, IF, CNSS…)" className="sm:col-span-2"><Input value={q.legal} onChange={txt('legal')} /></Field>
        <Field label="Téléphones"><Input value={q.phones} onChange={txt('phones')} /></Field>
        <Field label="Couleur">
          <div className="flex items-center gap-2">
            <input type="color" className="h-10 w-14 rounded border" value={q.color} onChange={txt('color')} />
            <Input value={q.color} onChange={txt('color')} className="w-28" />
          </div>
        </Field>
        <Field label="Logo (PNG ou JPEG)">
          <div className="flex items-center gap-3">
            <img src={q.logo || '/devis-logo.jpg'} alt="Logo" className="h-12 rounded border bg-white object-contain p-1" />
            <Input
              type="file"
              accept="image/png,image/jpeg"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  setQ({ ...q, logo: await logoDataUrl(f) });
                } catch {
                  toast.error('Logo trop lourd');
                }
              }}
            />
            {q.logo && <Button variant="ghost" size="sm" onClick={() => setQ({ ...q, logo: '' })}>Logo Mansi</Button>}
          </div>
        </Field>
        <Field label="Prochain numéro de devis" hint="Le numéro devient N-année, par exemple 341-2026"><Input inputMode="numeric" value={next} onChange={(e) => setNext(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="Description des dalles (une ligne par info)" className="sm:col-span-2"><Textarea rows={6} value={q.product_desc} onChange={txt('product_desc')} /></Field>
        <div className="grid grid-cols-2 gap-3 sm:col-span-2 sm:grid-cols-4">
          <Field label="Prix HT / dalle"><Input {...price('price_tile')} /></Field>
          <Field label="Prix HT / m²"><Input {...price('price_m2')} /></Field>
          <Field label="Prix HT / plinthe"><Input {...price('price_plinthe')} /></Field>
          <Field label="Prix HT / angle"><Input {...price('price_angle')} /></Field>
          <Field label="Livraison HT"><Input {...price('delivery_price')} /></Field>
          <Field label="Pose HT / m²"><Input {...price('pose_price_m2')} /></Field>
          <Field label="TVA (%)"><Input {...price('tva_rate')} /></Field>
        </div>
        <Field label="Texte sous le devis (optionnel)" className="sm:col-span-2"><Input value={q.footer_note} onChange={txt('footer_note')} placeholder="Ex: Devis valable 15 jours. Avance de 30% à la commande." /></Field>
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="outline" onClick={preview}>Aperçu PDF</Button>
          <Button onClick={submit} disabled={save.isPending}>Save</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Status({ ok, label, children }: { ok: boolean; label: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border p-3">
      {ok ? <CheckCircle2 className="mt-0.5 size-5 text-emerald-600" /> : <XCircle className="mt-0.5 size-5 text-muted-foreground" />}
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">
          {label} <span className="text-xs font-normal text-muted-foreground">{ok ? 'configured' : 'not configured'}</span>
        </p>
        {children}
      </div>
    </div>
  );
}

function copy(text: string) {
  navigator.clipboard.writeText(text).then(() => toast.success('Copied'));
}

function Integrations({ data }: { data: SettingsData }) {
  const save = useSave();
  const i = data.integrations;
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 pt-5">
        <Status ok={i.sheets.driver === 'sheets' && !!i.sheets.sheetUrl} label="Google Sheets database">
          {i.sheets.sheetUrl ? (
            <a className="inline-flex items-center gap-1 text-primary" href={i.sheets.sheetUrl} target="_blank" rel="noreferrer">Open the spreadsheet <ExternalLink className="size-3" /></a>
          ) : (
            <p className="text-xs text-muted-foreground">Running in {i.sheets.driver} mode.</p>
          )}
          {i.retryQueue > 0 && <p className="text-xs text-amber-600">{i.retryQueue} write batch(es) waiting in the retry queue (flushed every minute).</p>}
        </Status>
        <Status ok={i.whatsapp.configured && i.whatsapp.appSecretSet} label="WhatsApp Cloud API">
          <p className="text-xs text-muted-foreground">Webhook URL (subscribe to “messages”):</p>
          <button onClick={() => copy(i.whatsapp.webhookUrl)} className="mt-1 flex items-center gap-1 break-all rounded-lg bg-muted px-2 py-1 text-start font-mono text-xs">{i.whatsapp.webhookUrl} <Copy className="size-3 shrink-0" /></button>
          {!i.whatsapp.verifyTokenSet && <p className="text-xs text-destructive">WHATSAPP_VERIFY_TOKEN secret missing.</p>}
          {!i.whatsapp.appSecretSet && <p className="text-xs text-destructive">WHATSAPP_APP_SECRET missing: webhooks will be rejected.</p>}
          <Button
            size="sm"
            variant="outline"
            className="mt-1 self-start"
            onClick={() =>
              api<{ ok: boolean; number?: string; name?: string; quality?: string; status?: string; error?: string; subscribed?: string[]; subscribedNow?: boolean; subscribeError?: string; wabaId?: string; wabaSaved?: string; wabaLog?: string[]; lastHook?: { at: string; signature: boolean } | null }>('/settings/whatsapp-test', { method: 'POST' }).then((r) => {
                const hook = r.lastHook ? `Dernier message reçu de Meta: ${new Date(r.lastHook.at).toLocaleString()}${r.lastHook.signature ? '' : ' (signature refusée: vérifier WHATSAPP_APP_SECRET)'}` : 'Aucun message reçu de Meta pour l’instant';
                const sub = r.subscribeError ? `Abonnement webhook: erreur ${r.subscribeError}` : r.subscribedNow ? 'Abonnement webhook: activé maintenant ✓' : r.subscribed ? `Abonné: ${r.subscribed.join(', ') || 'aucune app'}` : '';
                const waba = r.wabaId ? `Vrai ID du compte WhatsApp: ${r.wabaId} (enregistré: ${r.wabaSaved || 'aucun'})` : r.wabaLog?.length ? `Recherche du compte: ${r.wabaLog.join(' | ')}` : '';
                const desc = [waba, sub, hook].filter(Boolean).join(' · ');
                console.info('whatsapp-test', r);
                if (r.ok) toast.success(`WhatsApp OK: ${r.number} · ${r.name}${r.quality ? ` · qualité ${r.quality}` : ''}`, { description: desc, duration: 20000 });
                else toast.error(`WhatsApp: ${r.error}`, { description: hook, duration: 20000 });
              })
            }
          >
            Test WhatsApp
          </Button>
        </Status>
        <Status ok={i.push.configured} label="Web Push (VAPID)">
          <Button size="sm" variant="outline" className="mt-1" onClick={() => api('/push/test', { method: 'POST' }).then((r) => toast.info(`Sent to ${(r as { sent: number }).sent} device(s)`))}>Send test push to me</Button>
        </Status>
        <Status ok={i.metaAds.configured} label="Meta Ads spend sync">
          <p className="text-xs text-muted-foreground">Imports daily spend for each Facebook/Instagram campaign into Expenses (category “ads”) every hour, so cost per lead and ROAS are automatic.</p>
          {i.metaAds.configured ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">Ad account <code className="rounded bg-muted px-1">{i.metaAds.accountId}</code></span>
              <Button size="sm" variant="outline" onClick={() => api<{ rows: number; written: number }>('/settings/meta-ads-sync', { method: 'POST', body: { days: 30 } }).then((r) => toast.success(`Synced: ${r.rows} Meta rows, ${r.written} expense change(s)`)).catch((e: Error) => toast.error(e.message))}>Sync last 30 days now</Button>
              <Button size="sm" variant="outline" onClick={() => { toast.info('Importing the full history, this can take a minute…'); api<{ rows: number; written: number }>('/settings/meta-ads-sync', { method: 'POST', body: { days: 400 } }).then((r) => toast.success(`Full history: ${r.rows} Meta rows, ${r.written} expense change(s)`)).catch((e: Error) => toast.error(e.message)); }}>Re-import full history</Button>
              <span className="w-full text-xs text-muted-foreground">Automatic every hour. Not needed day to day: the buttons only force an update now.</span>
            </div>
          ) : (
            <p className="text-xs text-destructive">Set META_ADS_ACCOUNT_ID and META_ADS_TOKEN (ads_read) to enable.</p>
          )}
        </Status>
        <Status ok={i.capi.configured} label="Meta Conversions API (optional)">
          <p className="text-xs text-muted-foreground">Sends “Contact” when a new WhatsApp lead writes, and “Purchase” when a deal is won, with hashed phone + fbp/fbc so Meta optimises for real conversations.</p>
          {i.capi.configured && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Toggle label="Enabled" checked={i.capi.enabled} onChange={(v) => save.mutate({ path: '/settings', method: 'PATCH', body: { capi_enabled: v } })} />
              <Button size="sm" variant="outline" onClick={() => api<{ ok: boolean }>('/settings/capi-test', { method: 'POST' }).then((r) => toast[r.ok ? 'success' : 'error'](r.ok ? 'Event accepted by Meta' : 'Not sent (disabled or rejected)'))}>Send test event</Button>
            </div>
          )}
        </Status>
      </CardContent>
    </Card>
  );
}

function Website({ data }: { data: SettingsData }) {
  const qc = useQueryClient();
  const rotate = useMutation({
    mutationFn: () => api('/settings/rotate-key', { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      toast.success('New key generated: update the snippet on your website');
    },
  });
  const num = data.settings.whatsapp_display_number || '2126XXXXXXXX';
  const snippet = `<script src="${data.origin}/leadflow.js" data-key="${data.publicApiKey}" data-whatsapp="${num}" defer></script>`;
  const button = `<a href="https://wa.me/${num}" data-leadflow-whatsapp>Chat on WhatsApp</a>`;
  const form = `<form data-leadflow-form>
  <input name="full_name" required placeholder="Name">
  <input name="phone" type="tel" required placeholder="Phone">
  <input name="city" placeholder="City">
  <input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
  <button>Call me back</button>
</form>`;
  const block = (title: string, code: string, desc?: string) => (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {desc && <CardDescription>{desc}</CardDescription>}
      </CardHeader>
      <CardContent>
        <div className="relative">
          <pre className="overflow-x-auto rounded-xl bg-muted p-3 text-xs"><code>{code}</code></pre>
          <Button size="icon-sm" variant="ghost" className="absolute end-1 top-1" onClick={() => copy(code)} aria-label="Copy"><Copy /></Button>
        </div>
      </CardContent>
    </Card>
  );
  return (
    <div className="flex flex-col gap-3">
      {block('1. Add the snippet (before </body>)', snippet, 'Captures UTM, ad name, fbclid, _fbp/_fbc, landing page and referrer for 30 days. Under 5 KB, no dependencies.')}
      {block('2. WhatsApp buttons', button, 'Any element with data-leadflow-whatsapp gets a tracking code. Clicks are only counted; a lead is created when the visitor actually sends the message. If the CRM is unreachable the visitor still gets to WhatsApp.')}
      {block('3. Forms', form, 'Forms with data-leadflow-form are sent to the CRM. Or call LeadFlow.submitForm(formElement) yourself. Listen to the "leadflow:success" event to show your own message (add data-silent).')}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 pt-5 text-sm">
          <span>Public API key: <code className="rounded bg-muted px-1">{data.publicApiKey}</code></span>
          <Button size="sm" variant="outline" onClick={() => confirm('Generate a new key? The old one stops working immediately.') && rotate.mutate()}>
            <RefreshCw /> Rotate
          </Button>
          <p className="w-full text-xs text-muted-foreground">Also add your website origin to PUBLIC_CORS_ORIGINS (wrangler.toml) so browsers may call the API.</p>
        </CardContent>
      </Card>
    </div>
  );
}

function Backup({ data }: { data: SettingsData }) {
  const [busy, setBusy] = useState(false);
  const download = async (format: 'csv' | 'json') => {
    setBusy(true);
    try {
      const res = await api<{ exportedAt: string; tabs: Record<string, Record<string, unknown>[]> }>('/settings/backup');
      const stamp = res.exportedAt.slice(0, 10);
      if (format === 'json') save(new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' }), `leadflow-backup-${stamp}.json`);
      else for (const [tab, rows] of Object.entries(res.tabs)) if (rows.length) save(new Blob(['﻿' + toCsv(rows)], { type: 'text/csv' }), `leadflow-${tab}-${stamp}.csv`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Backup failed');
    } finally {
      setBusy(false);
    }
  };
  const xlsx = data.integrations.sheets.sheetUrl ? `${data.integrations.sheets.sheetUrl}/export?format=xlsx` : '';
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 pt-5">
        <p className="text-sm text-muted-foreground">The Google Sheet itself is a live, readable mirror of everything. Download a copy regularly:</p>
        <div className="flex flex-wrap gap-2">
          {xlsx && (
            <Button asChild>
              <a href={xlsx} target="_blank" rel="noreferrer"><Download /> Download .xlsx (Google)</a>
            </Button>
          )}
          <Button variant="outline" onClick={() => download('csv')} disabled={busy}><Download /> CSV (one file per tab)</Button>
          <Button variant="outline" onClick={() => download('json')} disabled={busy}><Download /> JSON (everything)</Button>
        </div>
        <p className="text-xs text-muted-foreground">The .xlsx link works for the sheet owner (signed into Google). Password hashes are never exported.</p>
      </CardContent>
    </Card>
  );
}

function toCsv(rows: Record<string, unknown>[]): string {
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
}

function save(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Daily goals and points for the team (shown on each agent's Today page and in Activity › Objectifs). */
function GoalsEditor({ data }: { data: SettingsData }) {
  const save = useSave();
  const [g, setG] = useState<GoalSettings>({ ...DEFAULT_GOALS, ...data.settings.goals, points: { ...DEFAULT_GOALS.points, ...data.settings.goals?.points } });
  const target = (k: 'calls' | 'reached' | 'orders' | 'sales', label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <Input type="number" min={0} value={String(g[k])} onChange={(e) => setG({ ...g, [k]: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
    </Field>
  );
  const pts = (k: keyof GoalSettings['points'], label: string) => (
    <Field label={label}>
      <Input type="number" min={0} value={String(g.points[k])} onChange={(e) => setG({ ...g, points: { ...g.points, [k]: Math.max(0, Math.round(Number(e.target.value) || 0)) } })} />
    </Field>
  );
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Objectifs du jour</CardTitle>
          <CardDescription>Chaque agent voit ses objectifs et ses points sur la page Today. Vous voyez tout le monde dans Activité › Objectifs. 0 = pas d’objectif pour cette ligne.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Toggle checked={g.enabled} onChange={(v) => setG({ ...g, enabled: v })} label="Activer les objectifs et les points" />
          </div>
          {!(g.smart_followups || g.smart_new_leads) && target('calls', 'Appels par jour', 'Nombre fixe d’appels, joints ou non.')}
          {target('reached', 'Personnes jointes par jour', 'Appels sauf « pas de réponse » et « mauvais numéro ».')}
          {target('orders', 'Commandes envoyées par jour', 'Commandes envoyées pour validation (sauf refusées).')}
          {target('sales', 'Ventes par jour', 'Leads passés en Gagné.')}
          <div className="flex flex-col gap-2 sm:col-span-2">
            <p className="text-sm font-medium">Appels du jour : objectif automatique (selon le travail de chaque agent)</p>
            <p className="text-xs text-muted-foreground">L’objectif d’appels = les clients à appeler ce jour-là, chacun compté une fois. Il change chaque jour. Désactivez les deux pour revenir à un nombre fixe.</p>
            <Toggle checked={g.smart_followups} onChange={(v) => setG({ ...g, smart_followups: v })} label="Compter les rappels et relances prévus aujourd’hui et en retard" />
            <Toggle checked={g.smart_new_leads} onChange={(v) => setG({ ...g, smart_new_leads: v })} label="Compter ses nouveaux leads jamais appelés (arrivés avant la fin de la journée de travail)" />
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Points</CardTitle>
          <CardDescription>Gagnés à chaque action. Le bonus s’ajoute quand tous les objectifs du jour sont atteints. Les jours de suite donnent la série 🔥, et le classement additionne les points de la semaine et du mois.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {pts('call', 'Par appel')}
          {pts('reached', 'Par personne jointe (en plus)')}
          {pts('followup', 'Par relance faite')}
          {pts('new_lead', 'Par nouveau lead appelé')}
          {pts('order', 'Par commande')}
          {pts('sale', 'Par vente')}
          {pts('day_bonus', 'Bonus journée réussie')}
          <Button className="col-span-2 self-end sm:col-span-4 sm:justify-self-end" onClick={() => save.mutate({ path: '/settings', method: 'PATCH', body: { goals: g } })}>
            Enregistrer
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
