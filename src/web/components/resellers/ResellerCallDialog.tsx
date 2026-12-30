import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { formatPhone } from '@shared/phone';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { CATEGORY_LABEL, categoryOfRow, resellerName, WhatsAppButton, type ResellerRow, type RStatus } from './ResellerForm';

/** The activity cell, whatever its column was called in the imported file. */
export function activityOf(r: { extra: Record<string, string> | null }) {
  const e = r.extra ?? {};
  return e['Activité'] ?? Object.entries(e).find(([k]) => /activ|m[eé]tier|sp[eé]cialit/i.test(k))?.[1] ?? '';
}

/**
 * After a call with a revendeur / poseur: pick their status, complete name, city and activity, add a note.
 * No reminder (revendeurs make their own proposal once they know our prices).
 */
export function ResellerCallDialog({ reseller, statuses, lastNote, onClose }: { reseller: ResellerRow; statuses: RStatus[]; lastNote?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState(reseller.status);
  const [f, setF] = useState({ name: reseller.name, company: reseller.company, city: reseller.city, category: categoryOfRow(reseller) as string, activity: activityOf(reseller) });
  const [note, setNote] = useState('');
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((s) => ({ ...s, [k]: e.target.value }));

  const save = useMutation({
    mutationFn: async () => {
      await api(`/resellers/${reseller.id}`, { method: 'PATCH', body: { status, ...f } });
      const label = statuses.find((s) => s.id === status)?.label ?? status;
      // the note goes to the revendeur's history (client card); older notes stay there
      if (note.trim() && reseller.lead_code) await api(`/leads/${reseller.lead_code}/notes`, { body: { body: `[${label}] ${note.trim()}` } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['resellers'] });
      qc.invalidateQueries({ queryKey: ['reseller'] });
      qc.invalidateQueries({ queryKey: ['lead', reseller.lead_code] });
      toast.success('Enregistré');
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{resellerName(reseller)}</DialogTitle>
          <DialogDescription className="flex items-center gap-2">
            <span>{formatPhone(reseller.phone_e164)}</span>
            <WhatsAppButton phone={reseller.phone_e164} className="ms-auto h-9 px-3 text-sm" />
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4 text-sm" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">Statut</span>
            <div className="grid grid-cols-2 gap-2">
              {statuses.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStatus(s.id)}
                  aria-pressed={status === s.id}
                  className={cn('flex items-center gap-2 rounded-xl border px-3 py-2.5 text-start font-medium transition-colors', status === s.id ? 'text-white' : 'hover:bg-muted')}
                  style={status === s.id ? { background: s.color, borderColor: s.color } : undefined}
                >
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: status === s.id ? '#fff' : s.color }} />
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Nom du contact"><Input value={f.name} onChange={set('name')} placeholder="Facultatif" /></Field>
            <Field label="Société"><Input value={f.company} onChange={set('company')} placeholder="Facultatif" /></Field>
            <Field label="Ville"><Input value={f.city} onChange={set('city')} placeholder="Facultatif" /></Field>
            <Field label="Type">
              <Select value={f.category} onChange={set('category')}>
                {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Activité" wide><Input value={f.activity} onChange={set('activity')} placeholder="Quincaillerie, carreleur, magasin de sol…" /></Field>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">Note</span>
            {lastNote && <p className="rounded-lg bg-muted px-3 py-2 text-xs italic text-muted-foreground">Dernière note : « {lastNote} »</p>}
            <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ce qu'il a dit, prix annoncé…" />
          </div>

          <div className="flex gap-2">
            <Button type="button" variant="ghost" className="flex-1" onClick={onClose}>Retour</Button>
            <Button type="submit" className="flex-1" disabled={save.isPending}>Enregistrer</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={wide ? 'col-span-2 flex flex-col gap-1' : 'flex flex-col gap-1'}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
