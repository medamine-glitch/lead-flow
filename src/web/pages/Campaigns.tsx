import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import type { GroupMetrics } from '@shared/metrics';
import type { Campaign } from '@shared/types';
import { RangePicker, useRange } from '@/components/RangePicker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { api, ApiError } from '@/lib/api';
import { money, num, ratio } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface MetaCampaign {
  id: string;
  name: string;
  effective_status: string;
  objective?: string;
  start_time?: string;
  stop_time?: string;
}

interface Row {
  id: string;
  name: string;
  sub: string;
  status: string;
  active: boolean;
  m?: GroupMetrics;
  crm?: Campaign;
}

const STATUS_FR: Record<string, string> = { ACTIVE: 'Active', PAUSED: 'En pause', CAMPAIGN_PAUSED: 'En pause', ADSET_PAUSED: 'En pause', ARCHIVED: 'Archivée', WITH_ISSUES: 'Problème', IN_PROCESS: 'En cours', PENDING_REVIEW: 'En revue', DISAPPROVED: 'Refusée' };

export default function Campaigns() {
  const { t } = useI18n();
  const [edit, setEdit] = useState<Campaign | 'new' | null>(null);
  const { preset, range, setPreset } = useRange();
  const [show, setShow] = useState<'all' | 'active' | 'spent'>('spent');
  const { data, isLoading } = useQuery({ queryKey: ['campaigns'], queryFn: () => api<{ campaigns: Campaign[] }>('/campaigns') });
  const meta = useQuery({ queryKey: ['campaigns', 'meta'], queryFn: () => api<{ configured: boolean; campaigns: MetaCampaign[]; error?: string }>('/campaigns/meta'), staleTime: 300_000 });
  const dash = useQuery({ queryKey: ['dashboard', range], queryFn: () => api<{ campaigns: GroupMetrics[] }>(`/dashboard?from=${range.from}&to=${range.to}`) });
  const metrics = new Map((dash.data?.campaigns ?? []).map((c) => [c.key, c]));

  const rows: Row[] = [];
  const used = new Set<string>();
  const crmUsed = new Set<string>();
  for (const mc of meta.data?.campaigns ?? []) {
    // same key as the spend sync: a CRM campaign whose utm_campaign is the Meta name or id, else the Meta name
    const crm = data?.campaigns.find((c) => c.utm_campaign === mc.name || c.utm_campaign === mc.id);
    const key = crm?.utm_campaign ?? mc.name;
    const m = metrics.get(key) ?? metrics.get(mc.id);
    used.add(key);
    used.add(mc.id);
    if (crm) crmUsed.add(crm.id);
    rows.push({ id: mc.id, name: mc.name, sub: `Meta · ${mc.objective?.replace('OUTCOME_', '').toLowerCase() ?? ''}${mc.start_time ? ` · depuis ${mc.start_time.slice(0, 10)}` : ''}`, status: STATUS_FR[mc.effective_status] ?? mc.effective_status, active: mc.effective_status === 'ACTIVE', m, crm });
  }
  for (const c of data?.campaigns ?? []) {
    if (crmUsed.has(c.id)) continue;
    used.add(c.utm_campaign);
    rows.push({ id: c.id, name: c.name, sub: `${c.platform} · ${c.utm_campaign}`, status: c.status, active: c.status === 'active', m: metrics.get(c.utm_campaign), crm: c });
  }
  // spend or leads under a key no campaign above uses (deleted Meta campaigns, other utm values)
  for (const m of dash.data?.campaigns ?? []) {
    if (used.has(m.key) || !(m.adSpend || m.leads || m.won)) continue;
    rows.push({ id: `k:${m.key}`, name: m.key === '(none)' || !m.key ? 'Sans campagne (bouche à oreille, direct…)' : m.key, sub: 'Autre source', status: '', active: false, m });
  }
  const visible = rows
    .filter((r) => (show === 'active' ? r.active : show === 'spent' ? !!(r.m?.adSpend || r.m?.leads || r.m?.won) || r.active : true))
    .sort((a, b) => Number(b.active) - Number(a.active) || (b.m?.adSpend ?? 0) - (a.m?.adSpend ?? 0));
  const total = visible.reduce((s, r) => ({ spend: s.spend + (r.m?.adSpend ?? 0), won: s.won + (r.m?.won ?? 0), revenue: s.revenue + (r.m?.revenue ?? 0) }), { spend: 0, won: 0, revenue: 0 });

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t('nav.campaigns')}</h1>
        <div className="ms-auto flex flex-wrap items-center gap-2">
          <RangePicker preset={preset} onChange={setPreset} />
          <Select value={show} onChange={(e) => setShow(e.target.value as typeof show)} className="w-48" aria-label="Campagnes affichées">
            <option value="spent">Avec dépenses / leads</option>
            <option value="active">Actives seulement</option>
            <option value="all">Toutes les campagnes</option>
          </Select>
          <Button variant="outline" onClick={() => setEdit('new')}>
            <Plus /> {t('common.add')}
          </Button>
        </div>
      </header>
      <p className="text-sm text-muted-foreground">
        Toutes les campagnes de votre compte Meta Ads, lues automatiquement. Dépenses synchronisées chaque heure. CAC = ce que vous a coûté un client qui a acheté.
      </p>
      {meta.data && !meta.data.configured && <p className="text-sm text-destructive">Meta Ads n’est pas connecté (Settings › Integrations).</p>}
      {meta.data?.error && <p className="text-sm text-destructive">Meta : {meta.data.error}</p>}
      {(isLoading || meta.isLoading) && <Skeleton className="h-40" />}
      {visible.length > 0 && (
        <div className="grid grid-cols-3 gap-3">
          <Card className="p-3"><p className="text-xs text-muted-foreground">Dépensé</p><p className="tabular text-lg font-semibold">{money(total.spend)}</p></Card>
          <Card className="p-3"><p className="text-xs text-muted-foreground">Clients gagnés</p><p className="tabular text-lg font-semibold">{num(total.won)}</p></Card>
          <Card className="p-3"><p className="text-xs text-muted-foreground">Coût par client (CAC)</p><p className="tabular text-lg font-semibold">{money(total.won ? total.spend / total.won : null)}</p></Card>
        </div>
      )}
      {!isLoading && !meta.isLoading && visible.length === 0 && <EmptyState icon={Megaphone} title="Aucune campagne sur cette période" hint="Changez la période ou affichez « Toutes les campagnes »." />}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {visible.map((r) => {
          const m = r.m;
          return (
            <Card key={r.id} className="p-4">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold" title={r.name}>{r.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{r.sub}</p>
                </div>
                {r.status && <Badge variant={r.active ? 'default' : 'secondary'}>{r.status}</Badge>}
                {r.crm && (
                  <Button size="icon-sm" variant="ghost" onClick={() => setEdit(r.crm!)} aria-label="Edit">
                    <Pencil />
                  </Button>
                )}
              </div>
              <dl className="tabular mt-3 grid grid-cols-3 gap-2 text-sm">
                <Metric label="Dépensé" v={money(m?.adSpend ?? 0, { compact: true })} />
                <Metric label="Leads" v={num(m?.leads ?? 0)} />
                <Metric label="Coût / lead" v={money(m?.costPerLead ?? null)} />
                <Metric label="Clients gagnés" v={num(m?.won ?? 0)} />
                <Metric label="Coût / client" v={money(m?.cac ?? null)} />
                <Metric label="Chiffre d’affaires" v={money(m?.revenue ?? 0, { compact: true })} />
                <Metric label="Messages" v={num(m?.waLeads ?? 0)} />
                <Metric label="Clics" v={num(m?.clicks ?? 0)} />
                <Metric label="ROAS" v={ratio(m?.roas ?? null)} />
              </dl>
            </Card>
          );
        })}
      </div>
      {edit && <CampaignDialog campaign={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function Metric({ label, v }: { label: string; v: string }) {
  return (
    <div>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="font-medium">{v}</dd>
    </div>
  );
}

function CampaignDialog({ campaign, onClose }: { campaign: Campaign | null; onClose: () => void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [f, setF] = useState({
    name: campaign?.name ?? '',
    platform: campaign?.platform ?? 'meta',
    utm_campaign: campaign?.utm_campaign ?? '',
    status: campaign?.status ?? 'active',
    budget: String(campaign?.budget ?? ''),
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, budget: Number(f.budget) || 0 };
      return campaign ? api(`/campaigns/${campaign.id}`, { method: 'PATCH', body }) : api('/campaigns', { body });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['campaigns'] });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed'),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{campaign ? t('common.edit') : t('common.add')} campaign</DialogTitle>
        </DialogHeader>
        <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <div className="col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="c-name">Name</Label>
            <Input id="c-name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="c-utm">utm_campaign</Label>
            <Input id="c-utm" required value={f.utm_campaign} onChange={(e) => setF({ ...f, utm_campaign: e.target.value.trim() })} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="c-platform">Platform</Label>
            <Select id="c-platform" value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })}>
              {['meta', 'google', 'tiktok', 'other'].map((p) => <option key={p} value={p}>{p}</option>)}
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="c-status">Status</Label>
            <Select id="c-status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
              {['active', 'paused', 'ended'].map((p) => <option key={p} value={p}>{p}</option>)}
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="c-budget">Monthly budget</Label>
            <Input id="c-budget" type="number" min={0} value={f.budget} onChange={(e) => setF({ ...f, budget: e.target.value })} />
          </div>
          <div className="col-span-2 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={save.isPending}>{t('common.save')}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
