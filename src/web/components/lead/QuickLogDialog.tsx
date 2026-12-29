import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Calculator, CalendarClock, PhoneCall } from 'lucide-react';
import { CalculatorDialog } from '@/components/orders/Calculator';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { planAfterCall } from '@shared/reminders';
import { LOST_REASONS, type Lead, type LeadCard } from '@shared/types';
import { formatPhone } from '@shared/phone';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { useBoot } from '@/hooks/useBoot';
import { api, ApiError } from '@/lib/api';
import { fromLocalInput, relative, toLocalInput } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useStageDialogs } from './StageDialogs';

type MiniLead = Pick<LeadCard, 'code' | 'full_name' | 'phone_e164' | 'call_attempts' | 'stage' | 'updated_at'> & Partial<LeadCard>;

const PRESETS: { label: string; ms: number | 'tomorrow' | null }[] = [
  { label: '+1h', ms: 3_600_000 },
  { label: 'Tomorrow', ms: 'tomorrow' },
  { label: '+2d', ms: 2 * 86_400_000 },
  { label: '+1w', ms: 7 * 86_400_000 },
];

/** A tap on "Appeler" that is cancelled within this time counts as a mistake (no result needed). */
const MISTAKE_MS = 20_000;
const NAME_REQUIRED = new Set(['interested', 'thinking', 'price_too_high', 'didnt_like_service', 'became_client']);

export default function QuickLogDialog({ lead, onClose, onBack, startedAt }: { lead: MiniLead; onClose: () => void; onBack?: () => void; startedAt?: number }) {
  const required = !!startedAt;
  const [canSkip, setCanSkip] = useState(() => !!startedAt && Date.now() - startedAt < MISTAKE_MS);
  useEffect(() => {
    if (!canSkip || !startedAt) return;
    const id = setTimeout(() => setCanSkip(false), Math.max(0, MISTAKE_MS - (Date.now() - startedAt)));
    return () => clearTimeout(id);
  }, [canSkip, startedAt]);
  const { t } = useI18n();
  const boot = useBoot();
  const qc = useQueryClient();
  const { openWon, openLost } = useStageDialogs();
  const [outcome, setOutcome] = useState('');
  const [note, setNote] = useState('');
  const [when, setWhen] = useState(''); // datetime-local (org tz)
  const [touched, setTouched] = useState(false);
  const [noFollowup, setNoFollowup] = useState(false);
  const [keepTrying, setKeepTrying] = useState(false);
  const [lostReason, setLostReason] = useState('');
  // unknown client (WhatsApp lead typed in without a name): ask who it was once the call is done
  const askName = !lead.full_name?.trim();
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [surface, setSurface] = useState('');
  // the name is required only when the client really talked (interested, thinking, price…); optional otherwise
  const reachedClient = !!outcome && NAME_REQUIRED.has(outcome);
  const nameMissing = askName && reachedClient && !name.trim();

  const plan = useMemo(
    () =>
      outcome
        ? planAfterCall({ outcome, attemptsAfter: keepTrying ? 1 : lead.call_attempts + 1, currentStage: lead.stage, now: new Date(), settings: boot.settings })
        : null,
    [outcome, lead, boot.settings, keepTrying],
  );

  useEffect(() => {
    if (!plan || touched) return;
    setWhen(toLocalInput(plan.dueAt));
    setNoFollowup(!plan.dueAt);
    if (plan.confirmLost) setLostReason(outcome === 'wrong_number' ? 'wrong_number' : 'not_interested');
  }, [plan, touched, outcome]);

  const save = useMutation({
    mutationFn: async () => {
      const info: Record<string, string | number> = {};
      if (name.trim()) info.full_name = name.trim();
      if (city.trim()) info.city = city.trim();
      if (Number(surface.replace(',', '.')) > 0) info.surface = Number(surface.replace(',', '.'));
      if (Object.keys(info).length) await api(`/leads/${lead.code}`, { method: 'PATCH', body: info });
      return api<{ lead: Lead; plan: { dueAt: string | null; createDeal: boolean } }>(`/leads/${lead.code}/calls`, {
        body: {
          outcome,
          note: note.trim(),
          next_followup_at: noFollowup ? null : touched ? fromLocalInput(when) : undefined,
          lost_reason: lostReason,
          keep_trying: keepTrying || undefined,
        },
      });
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['lead', lead.code] });
      qc.invalidateQueries({ queryKey: ['today'] });
      qc.invalidateQueries({ queryKey: ['goals'] });
      qc.invalidateQueries({ queryKey: ['resellers'] });
      toast.success(res.plan.dueAt ? `Call logged · next follow-up ${relative(res.plan.dueAt)}` : 'Call logged');
      onClose();
      if (res.plan.createDeal) openWon({ ...lead, ...res.lead });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : t('common.error')),
  });

  // keyboard: 1-9 pick an outcome, Ctrl/Cmd+Enter saves
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && /^[1-9]$/.test(e.key)) {
        const o = boot.outcomes[Number(e.key) - 1];
        if (o) setOutcome(o.id);
      }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && outcome && !nameMissing) save.mutate();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [boot.outcomes, outcome, save, nameMissing]);

  const setPreset = (p: (typeof PRESETS)[number]) => {
    setTouched(true);
    setNoFollowup(false);
    if (p.ms === 'tomorrow') {
      const d = new Date(Date.now() + 86_400_000);
      setWhen(toLocalInput(d.toISOString()).slice(0, 11) + boot.settings.working_hours.start);
    } else if (typeof p.ms === 'number') setWhen(toLocalInput(new Date(Date.now() + p.ms).toISOString()));
  };

  const [calcOpen, setCalcOpen] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && (required ? onBack?.() : onClose())}>
      <DialogContent onPointerDownOutside={(e) => required && e.preventDefault()} onInteractOutside={(e) => required && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PhoneCall className="size-5 text-primary" /> {t('call.title')}
          </DialogTitle>
          <DialogDescription className="flex items-center gap-2">
            <span>{lead.full_name || formatPhone(lead.phone_e164)} · {t('lead.attempts')}: {lead.call_attempts}</span>
            <Button type="button" size="sm" variant="outline" className="ms-auto" onClick={() => setCalcOpen(true)}>
              <Calculator /> Calculateur
            </Button>
          </DialogDescription>
        </DialogHeader>
        {required && (
          <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            Appel en cours : choisissez le résultat pour continuer (pas de réponse, rappeler plus tard, intéressé…).
          </p>
        )}
        <CalculatorDialog open={calcOpen} onClose={() => setCalcOpen(false)} quoteLead={{ code: lead.code, full_name: lead.full_name, phone_e164: lead.phone_e164, city: lead.city ?? '' }} />

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (outcome && !nameMissing) save.mutate();
          }}
          className="flex flex-col gap-4"
        >
          <fieldset>
            <legend className="sr-only">{t('call.outcome')}</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {boot.outcomes.map((o, i) => (
                <button
                  type="button"
                  key={o.id}
                  onClick={() => setOutcome(o.id)}
                  aria-pressed={outcome === o.id}
                  className={cn(
                    'relative rounded-2xl border px-3 py-3 text-start text-sm font-medium transition-all active:scale-[0.98]',
                    outcome === o.id ? 'border-transparent text-white shadow-md' : 'hover:bg-muted',
                  )}
                  style={outcome === o.id ? { backgroundColor: o.color } : undefined}
                >
                  <span className="absolute end-2 top-1.5 text-[10px] opacity-50">{i + 1}</span>
                  {o.label}
                </button>
              ))}
            </div>
          </fieldset>

          {askName && !!outcome && !['no_answer', 'wrong_number'].includes(outcome) && (
            <div className="grid grid-cols-2 gap-2 rounded-2xl border border-primary/30 bg-accent/40 p-3">
              <p className="col-span-2 text-sm font-medium">{reachedClient ? 'Qui était-ce ? Le nom est obligatoire.' : 'Nom du client (si vous le connaissez)'}</p>
              <Input className="col-span-2" value={name} onChange={(e) => setName(e.target.value)} placeholder={reachedClient ? 'Nom du client *' : 'Nom du client'} maxLength={120} aria-label="Nom du client" autoFocus={reachedClient} />
              <Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Ville" maxLength={80} aria-label="Ville" />
              <Input value={surface} onChange={(e) => setSurface(e.target.value)} placeholder="Surface (m²)" inputMode="decimal" aria-label="Surface en m²" />
            </div>
          )}

          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('call.note')} maxLength={500} aria-label={t('call.note')} />

          {plan?.askKeepTrying && !keepTrying && (
            <div className="flex flex-col gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <p className="flex items-center gap-2 font-medium">
                <AlertTriangle className="size-4" /> {t('call.maxAttempts')}
              </p>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setKeepTrying(true)}>
                  {t('call.keepTrying')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={async () => {
                    await save.mutateAsync();
                    openLost(lead, 'unreachable');
                  }}
                >
                  {t('call.markLost')}
                </Button>
              </div>
            </div>
          )}

          {plan?.confirmLost && (
            <div className="flex flex-col gap-2 rounded-2xl border border-destructive/30 p-3">
              <Label>{t('lead.lostReason')}</Label>
              <div className="flex flex-wrap gap-1.5">
                {LOST_REASONS.map((r) => (
                  <button
                    type="button"
                    key={r}
                    onClick={() => setLostReason(r)}
                    className={cn('rounded-full border px-2.5 py-1 text-xs', lostReason === r && 'border-destructive bg-destructive/10 text-destructive')}
                  >
                    {r.replace(/_/g, ' ')}
                  </button>
                ))}
              </div>
            </div>
          )}

          {outcome && !plan?.confirmLost && !plan?.createDeal && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="ql-when" className="flex items-center gap-1.5">
                <CalendarClock className="size-3.5" /> {t('call.next')}
              </Label>
              <div className="flex flex-wrap gap-1.5">
                {PRESETS.map((p) => (
                  <button type="button" key={p.label} onClick={() => setPreset(p)} className="rounded-full border px-2.5 py-1 text-xs hover:bg-muted">
                    {p.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setTouched(true);
                    setNoFollowup(true);
                  }}
                  className={cn('rounded-full border px-2.5 py-1 text-xs', noFollowup && 'border-primary bg-accent')}
                >
                  {t('call.noFollowup')}
                </button>
              </div>
              {!noFollowup && (
                <Input
                  id="ql-when"
                  type="datetime-local"
                  value={when}
                  onChange={(e) => {
                    setTouched(true);
                    setWhen(e.target.value);
                  }}
                />
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            {!required ? (
              <Button type="button" variant="ghost" onClick={onClose}>
                {t('common.cancel')}
              </Button>
            ) : (
              <>
                {canSkip && (
                  <Button type="button" variant="ghost" onClick={onClose}>
                    Pas composé (erreur)
                  </Button>
                )}
                <Button type="button" variant="ghost" onClick={() => onBack?.()}>
                  Retour
                </Button>
              </>
            )}
            <Button type="submit" size="lg" disabled={!outcome || nameMissing || save.isPending || (plan?.confirmLost && !lostReason)} variant={plan?.confirmLost ? 'destructive' : 'default'}>
              {plan?.confirmLost ? `${t('call.save')} · ${t('call.markLost')}` : t('call.save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
