import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import type { LeadCard } from '@shared/types';
import { normalizePhone } from '@shared/phone';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { useBoot } from '@/hooks/useBoot';
import { useOpenLead } from '@/hooks/useLeads';
import { api, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

const schema = z.object({
  full_name: z.string().trim().max(120).optional().default(''),
  phone: z.string().trim().refine((v) => !!normalizePhone(v), 'Invalid phone number'),
  city: z.string().max(80).optional().default(''),
  service_interest: z.string().max(200).optional().default(''),
  campaign: z.string().max(200).optional().default(''),
  source: z.enum(['manual', 'form', 'whatsapp']).default('whatsapp'),
  assigned_to: z.string().optional().default(''),
  note: z.string().max(1000).optional().default(''),
});
type Form = z.infer<typeof schema>;

export default function NewLeadDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useI18n();
  const boot = useBoot();
  const qc = useQueryClient();
  const openLead = useOpenLead();
  const { register, handleSubmit, formState } = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: { source: 'whatsapp', assigned_to: boot.isAdmin ? '' : boot.user.id },
  });
  const create = useMutation({
    mutationFn: (v: Form) => api<{ lead: LeadCard; created: boolean }>('/leads', { body: v }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      toast.success(res.created ? 'Lead created' : 'This phone already exists: opened the existing lead');
      onOpenChange(false);
      openLead(res.lead.code);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : t('common.error')),
  });
  const err = (k: keyof Form) => formState.errors[k]?.message && <p className="text-xs text-destructive">{String(formState.errors[k]?.message)}</p>;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('lead.new')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit((v) => create.mutate(v))} className="grid grid-cols-2 gap-3" noValidate>
          <div className="col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="nl-name">{t('lead.name')} <span className="font-normal text-muted-foreground">(optionnel, demandé après l’appel)</span></Label>
            <Input id="nl-name" autoFocus {...register('full_name')} />
            {err('full_name')}
          </div>
          <div className="col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="nl-phone">{t('lead.phone')}</Label>
            <Input id="nl-phone" type="tel" inputMode="tel" placeholder="06 12 34 56 78" {...register('phone')} />
            {err('phone')}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="nl-city">{t('lead.city')}</Label>
            <Input id="nl-city" {...register('city')} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="nl-service">{t('lead.service')}</Label>
            <Input id="nl-service" {...register('service_interest')} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="nl-source">{t('lead.source')}</Label>
            <Select id="nl-source" {...register('source')}>
              <option value="whatsapp">{t('source.whatsapp')}</option>
              <option value="form">{t('source.form')}</option>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="nl-campaign">{t('lead.campaign')}</Label>
            <Input id="nl-campaign" {...register('campaign')} />
          </div>
          {boot.isAdmin && (
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="nl-assignee">{t('lead.assignee')}</Label>
              <Select id="nl-assignee" {...register('assigned_to')}>
                <option value="">Round-robin / {t('common.unassigned')}</option>
                {boot.users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div className="col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="nl-note">{t('lead.note')}</Label>
            <Textarea id="nl-note" rows={2} {...register('note')} />
          </div>
          <div className="col-span-2 mt-1 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
