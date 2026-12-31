import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MessageCircle, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { waLink } from '@/components/lead/bits';
import { Badge } from '@/components/ui/badge';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

export interface ResellerRow {
  id: string;
  name: string;
  company: string;
  phone_e164: string;
  phone_raw: string;
  email: string;
  city: string;
  address: string;
  ice: string;
  lead_code: string;
  status: string;
  category: 'revendeur' | 'poseur' | 'client' | 'bureau_etude' | 'promoteur' | 'architecte' | '' | string;
  price_tile: number;
  price_plinthe: number;
  price_angle: number;
  delivery_included: boolean;
  note: string;
  portal: boolean;
  has_password: boolean;
  last_login_at: string;
  extra: Record<string, string> | null;
  created_at: string;
}

/** A revendeur status (their own list, editable by the admin; 'active' = working partner). */
export interface RStatus {
  id: string;
  label: string;
  color: string;
}

export function StatusBadge({ statuses, id }: { statuses: RStatus[]; id: string }) {
  const s = statuses.find((x) => x.id === id);
  return <Badge color={s?.color ?? '#64748b'}>{s?.label ?? id}</Badge>;
}

/** Display name: company, contact or phone (name and company are optional). */
export const resellerName = (r: { company?: string; name?: string; phone_e164?: string; phone_raw?: string }) => r.company || r.name || r.phone_raw || r.phone_e164 || 'Sans nom';

export function WhatsAppButton({ phone, compact, className }: { phone: string; compact?: boolean; className?: string }) {
  if (!phone) return null;
  return (
    <a
      href={waLink(phone)}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
      title="WhatsApp"
      aria-label="WhatsApp"
      className={cn('inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#25D366] px-2.5 text-xs font-medium text-white hover:bg-[#1ebe5b] [&_svg]:size-4', className)}
    >
      <MessageCircle /> {!compact && 'WhatsApp'}
    </a>
  );
}

/** Admin: rename, recolour, add or remove the revendeur statuses. */
export function StatusEditor({ statuses, onClose }: { statuses: RStatus[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [list, setList] = useState(statuses.map((s) => ({ ...s })));
  const save = useMutation({
    mutationFn: () => api('/settings', { method: 'PATCH', body: { reseller_statuses: list.map((s) => ({ ...s, label: s.label.trim() })) } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['resellers'] });
      qc.invalidateQueries({ queryKey: ['reseller'] });
      toast.success('Statuts enregistrés');
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
  });
  const set = (i: number, patch: Partial<RStatus>) => setList((l) => l.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const add = () => {
    let id = 'statut_' + Math.random().toString(36).slice(2, 7);
    while (list.some((s) => s.id === id)) id += '1';
    setList((l) => [...l, { id, label: '', color: '#6366f1' }]);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Statuts des revendeurs</DialogTitle>
          <DialogDescription>Ces statuts sont propres aux revendeurs et poseurs (pas ceux des clients). « Partenaire actif » sert aux alertes d'inactivité et ne peut pas être supprimé.</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          {list.map((s, i) => (
            <div key={s.id} className="flex items-center gap-2">
              <input type="color" value={s.color} onChange={(e) => set(i, { color: e.target.value })} className="h-9 w-10 shrink-0 cursor-pointer rounded border bg-transparent" aria-label="Couleur" />
              <Input required maxLength={40} value={s.label} onChange={(e) => set(i, { label: e.target.value })} placeholder="Nom du statut" aria-label="Nom du statut" />
              <Button type="button" variant="ghost" size="icon-sm" disabled={s.id === 'active' || list.length <= 1} onClick={() => setList((l) => l.filter((_, j) => j !== i))} aria-label="Supprimer" title={s.id === 'active' ? 'Statut nécessaire' : 'Supprimer'}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" className="w-fit" onClick={add} disabled={list.length >= 20}><Plus /> Ajouter un statut</Button>
          <p className="text-xs text-muted-foreground">Un revendeur dont le statut est supprimé garde l'ancien nom jusqu'à ce que vous le changiez.</p>
          <Button type="submit" disabled={save.isPending}>Enregistrer</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export const CATEGORY_LABEL: Record<string, string> = { revendeur: 'Revendeur', poseur: 'Poseur', client: 'Client', bureau_etude: "Bureau d'étude", promoteur: 'Promoteur', architecte: 'Architecte' };
export const CATEGORY_PLURAL: Record<string, string> = { revendeur: 'Revendeurs', poseur: 'Poseurs', client: 'Clients', bureau_etude: "Bureaux d'étude", promoteur: 'Promoteurs', architecte: 'Architectes' };
export const categoryOfRow = (r: { category?: string }) => (r.category && r.category in CATEGORY_LABEL ? r.category : 'revendeur');

const n = (s: string) => Number(String(s).replace(',', '.')) || 0;

/** Create or edit a reseller: contact details, status and their own prices. */
export function ResellerForm({ reseller, statuses, onClose }: { reseller?: ResellerRow; statuses: RStatus[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    name: reseller?.name ?? '',
    company: reseller?.company ?? '',
    phone: reseller?.phone_raw || reseller?.phone_e164 || '',
    email: reseller?.email ?? '',
    city: reseller?.city ?? '',
    address: reseller?.address ?? '',
    ice: reseller?.ice ?? '',
    status: reseller?.status ?? 'new',
    category: reseller ? categoryOfRow(reseller) : 'revendeur',
    price_tile: reseller?.price_tile ? String(reseller.price_tile) : '',
    price_plinthe: reseller?.price_plinthe ? String(reseller.price_plinthe) : '',
    price_angle: reseller?.price_angle ? String(reseller.price_angle) : '',
    delivery_included: reseller?.delivery_included ?? false,
    note: reseller?.note ?? '',
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));

  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, price_tile: n(f.price_tile), price_plinthe: n(f.price_plinthe), price_angle: n(f.price_angle) };
      return reseller ? api(`/resellers/${reseller.id}`, { method: 'PATCH', body }) : api('/resellers', { body });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['resellers'] });
      qc.invalidateQueries({ queryKey: ['reseller'] });
      toast.success(reseller ? 'Revendeur mis à jour' : 'Revendeur ajouté');
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Échec'),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{reseller ? 'Modifier' : 'Nouveau revendeur ou poseur'}</DialogTitle>
          <DialogDescription>Seul le téléphone est obligatoire : il relie le revendeur à ses commandes de la feuille.</DialogDescription>
        </DialogHeader>
        <form className="grid grid-cols-2 gap-3 text-sm" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <Field label="Nom du contact"><Input value={f.name} onChange={set('name')} placeholder="Facultatif" /></Field>
          <Field label="Société"><Input value={f.company} onChange={set('company')} /></Field>
          <Field label="Téléphone *"><Input required inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="06…" /></Field>
          <Field label="Email (connexion)"><Input type="email" value={f.email} onChange={set('email')} /></Field>
          <Field label="Ville"><Input value={f.city} onChange={set('city')} placeholder="Facultatif" /></Field>
          <Field label="Statut">
            <Select value={f.status} onChange={set('status')}>
              {statuses.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              {!statuses.some((s) => s.id === f.status) && <option value={f.status}>{f.status}</option>}
            </Select>
          </Field>
          <Field label="Catégorie">
            <Select value={f.category} onChange={set('category')}>
              {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="ICE"><Input value={f.ice} onChange={set('ice')} /></Field>
          <Field label="Adresse" wide><Input value={f.address} onChange={set('address')} /></Field>
          <p className="col-span-2 -mb-1 mt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Prix revendeur (MAD)</p>
          <Field label="Prix par dalle"><Input inputMode="decimal" value={f.price_tile} onChange={set('price_tile')} placeholder="0" /></Field>
          <Field label="Prix par plinthe"><Input inputMode="decimal" value={f.price_plinthe} onChange={set('price_plinthe')} placeholder="0" /></Field>
          <Field label="Prix par angle"><Input inputMode="decimal" value={f.price_angle} onChange={set('price_angle')} placeholder="0" /></Field>
          <label className="flex items-end gap-2 pb-2 text-xs">
            <input type="checkbox" className="size-4" checked={f.delivery_included} onChange={(e) => setF((s) => ({ ...s, delivery_included: e.target.checked }))} />
            Livraison incluse dans ses prix
          </label>
          <Field label="Note" wide><Textarea rows={2} value={f.note} onChange={set('note')} /></Field>
          <Button type="submit" className="col-span-2" disabled={save.isPending}>{reseller ? 'Enregistrer' : 'Ajouter'}</Button>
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
