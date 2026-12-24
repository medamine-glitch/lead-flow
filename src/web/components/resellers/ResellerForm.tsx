import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { api, ApiError } from '@/lib/api';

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
  status: 'prospect' | 'active' | 'inactive' | string;
  category: 'revendeur' | 'poseur' | '' | string;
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

export const STATUS_LABEL: Record<string, string> = { prospect: 'Prospect', active: 'Actif', inactive: 'Inactif' };
export const STATUS_COLOR: Record<string, string> = { prospect: '#6366f1', active: '#16a34a', inactive: '#64748b' };
export const CATEGORY_LABEL: Record<string, string> = { revendeur: 'Revendeur', poseur: 'Poseur' };
export const categoryOfRow = (r: { category?: string }) => (r.category === 'poseur' ? 'poseur' : 'revendeur');

const n = (s: string) => Number(String(s).replace(',', '.')) || 0;

/** Create or edit a reseller: contact details, status and their own prices. */
export function ResellerForm({ reseller, onClose }: { reseller?: ResellerRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    name: reseller?.name ?? '',
    company: reseller?.company ?? '',
    phone: reseller?.phone_raw || reseller?.phone_e164 || '',
    email: reseller?.email ?? '',
    city: reseller?.city ?? '',
    address: reseller?.address ?? '',
    ice: reseller?.ice ?? '',
    status: reseller?.status ?? 'active',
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
          <DialogDescription>Le téléphone relie le revendeur à ses commandes de la feuille.</DialogDescription>
        </DialogHeader>
        <form className="grid grid-cols-2 gap-3 text-sm" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <Field label="Nom du contact *"><Input required value={f.name} onChange={set('name')} /></Field>
          <Field label="Société"><Input value={f.company} onChange={set('company')} /></Field>
          <Field label="Téléphone *"><Input required inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="06…" /></Field>
          <Field label="Email (connexion)"><Input type="email" value={f.email} onChange={set('email')} /></Field>
          <Field label="Ville"><Input value={f.city} onChange={set('city')} /></Field>
          <Field label="Statut">
            <Select value={f.status} onChange={set('status')}>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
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
