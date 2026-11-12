import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { LOST_REASONS, PAYMENT_METHODS, type LeadCard } from '@shared/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { useBoot } from '@/hooks/useBoot';
import { useUpdateLead } from '@/hooks/useLeads';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

type MiniLead = Pick<LeadCard, 'code' | 'full_name' | 'stage' | 'updated_at' | 'deal_value' | 'service_interest'> & Partial<LeadCard>;

interface Ctx {
  /** Change stage; Lost asks for a reason, Won opens the "create deal" dialog. */
  requestStage: (lead: MiniLead, stage: string) => void;
  openWon: (lead: MiniLead) => void;
  openLost: (lead: MiniLead, presetReason?: string) => void;
}

const StageCtx = createContext<Ctx>({ requestStage: () => {}, openWon: () => {}, openLost: () => {} });

export function StageDialogsProvider({ children }: { children: React.ReactNode }) {
  const update = useUpdateLead();
  const boot = useBoot();
  const [lost, setLost] = useState<{ lead: MiniLead; reason: string } | null>(null);
  const [won, setWon] = useState<MiniLead | null>(null);

  const requestStage = useCallback(
    (lead: MiniLead, stage: string) => {
      if (stage === lead.stage) return;
      const kind = boot.stage(stage)?.kind;
      if (kind === 'lost') setLost({ lead, reason: '' });
      else if (kind === 'won') setWon(lead);
      else update.mutate({ code: lead.code, patch: { stage }, expected: lead.updated_at });
    },
    [boot, update],
  );
  const value = useMemo<Ctx>(
    () => ({ requestStage, openWon: (l) => setWon(l), openLost: (l, r) => setLost({ lead: l, reason: r ?? '' }) }),
    [requestStage],
  );

  return (
    <StageCtx.Provider value={value}>
      {children}
      {lost && <LostDialog lead={lost.lead} preset={lost.reason} onClose={() => setLost(null)} />}
      {won && <WonDialog lead={won} onClose={() => setWon(null)} />}
    </StageCtx.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useStageDialogs() {
  return useContext(StageCtx);
}

const REASON_LABELS: Record<string, string> = {
  price_too_high: 'Price too high',
  didnt_like_service: "Didn't like the service",
  not_interested: 'Not interested',
  wrong_number: 'Wrong number',
  unreachable: 'Unreachable',
  chose_competitor: 'Chose a competitor',
  other: 'Other',
};

function LostDialog({ lead, preset, onClose }: { lead: MiniLead; preset: string; onClose: () => void }) {
  const { t } = useI18n();
  const update = useUpdateLead();
  const [reason, setReason] = useState(preset || '');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('call.confirmLost')}</DialogTitle>
          <DialogDescription>{lead.full_name}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          {LOST_REASONS.map((r) => (
            <button
              key={r}
              onClick={() => setReason(r)}
              className={`rounded-xl border px-3 py-2.5 text-start text-sm transition-colors ${reason === r ? 'border-destructive bg-destructive/10 text-destructive' : 'hover:bg-muted'}`}
            >
              {REASON_LABELS[r]}
            </button>
          ))}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={!reason}
            onClick={() => {
              update.mutate({ code: lead.code, patch: { stage: 'lost', lost_reason: reason }, expected: lead.updated_at });
              onClose();
            }}
          >
            {t('call.markLost')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function WonDialog({ lead, onClose }: { lead: MiniLead; onClose: () => void }) {
  const { t } = useI18n();
  const boot = useBoot();
  const qc = useQueryClient();
  const [amount, setAmount] = useState(String(lead.deal_value || ''));
  const [title, setTitle] = useState(lead.service_interest || '');
  const [paid, setPaid] = useState('');
  const [method, setMethod] = useState('cash');
  const create = useMutation({
    mutationFn: () =>
      api('/deals', {
        body: { lead_code: lead.code, title, amount: Number(amount) || 0, status: 'won', first_payment: Number(paid) || undefined, payment_method: method },
      }),
    onSuccess: () => {
      toast.success('🎉 Deal created');
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['lead', lead.code] });
      qc.invalidateQueries({ queryKey: ['finance'] });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed'),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('call.createDeal')}</DialogTitle>
          <DialogDescription>{lead.full_name}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="deal-title">Service / title</Label>
            <Input id="deal-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="deal-amount">
              {t('finance.amount')} ({boot.settings.currency})
            </Label>
            <Input id="deal-amount" inputMode="decimal" type="number" min={0} required value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
          </div>
          {boot.isAdmin && (
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="deal-paid">{t('finance.paid')} (optional)</Label>
                <Input id="deal-paid" inputMode="decimal" type="number" min={0} value={paid} onChange={(e) => setPaid(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="deal-method">{t('finance.method')}</Label>
                <Select id="deal-method" value={method} onChange={(e) => setMethod(e.target.value)}>
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={create.isPending || !amount}>
              {t('call.createDeal')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
