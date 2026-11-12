import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import type { GroupMetrics } from '@shared/metrics';
import type { Campaign } from '@shared/types';
import { presetRange } from '@/components/RangePicker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { api, ApiError } from '@/lib/api';
import { money, num, pct, ratio } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function Campaigns() {
  const { t } = useI18n();
  const [edit, setEdit] = useState<Campaign | 'new' | null>(null);
  const range = presetRange('30d');
  const { data, isLoading } = useQuery({ queryKey: ['campaigns'], queryFn: () => api<{ campaigns: Campaign[] }>('/campaigns') });
  const dash = useQuery({ queryKey: ['dashboard', range], queryFn: () => api<{ campaigns: GroupMetrics[] }>(`/dashboard?from=${range.from}&to=${range.to}`) });
  const metrics = new Map((dash.data?.campaigns ?? []).map((c) => [c.key, c]));

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-center gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t('nav.campaigns')}</h1>
        <Button className="ms-auto" onClick={() => setEdit('new')}>
          <Plus /> {t('common.add')}
        </Button>
      </header>
      <p className="text-sm text-muted-foreground">
        A campaign links your ads to leads through its <code className="rounded bg-muted px-1">utm_campaign</code>. Use the same value in your ad URLs. Metrics: last 30 days.
      </p>
      {isLoading && <Skeleton className="h-40" />}
      {data && data.campaigns.length === 0 && <EmptyState icon={Megaphone} title="No campaigns yet" hint="Add one per ad campaign to track clicks, real messages, cost per lead and ROAS." />}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {data?.campaigns.map((c) => {
          const m = metrics.get(c.utm_campaign);
          return (
            <Card key={c.id} className="p-4">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{c.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {c.platform} · <code>{c.utm_campaign}</code>
                  </p>
                </div>
                <Badge variant={c.status === 'active' ? 'default' : 'secondary'}>{c.status}</Badge>
                <Button size="icon-sm" variant="ghost" onClick={() => setEdit(c)} aria-label="Edit">
                  <Pencil />
                </Button>
              </div>
              <dl className="tabular mt-3 grid grid-cols-3 gap-2 text-sm">
                <Metric label="Clicks" v={num(m?.clicks ?? 0)} />
                <Metric label="Messages" v={num(m?.waLeads ?? 0)} />
                <Metric label="Click→msg" v={pct(m?.clickToMessageRate ?? null)} />
                <Metric label="Spend" v={money(m?.adSpend ?? 0, { compact: true })} />
                <Metric label="CPL" v={money(m?.costPerLead ?? null)} />
                <Metric label="CAC" v={money(m?.cac ?? null)} />
                <Metric label="Won" v={num(m?.won ?? 0)} />
                <Metric label="Revenue" v={money(m?.revenue ?? 0, { compact: true })} />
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
