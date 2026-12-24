import { Search, SlidersHorizontal, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { LeadCard } from '@shared/types';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { useBoot } from '@/hooks/useBoot';
import { useLeadFilters } from '@/hooks/useLeads';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function FilterBar({ leads, right }: { leads: LeadCard[]; right?: React.ReactNode }) {
  const { t } = useI18n();
  const boot = useBoot();
  const { filters, set, active } = useLeadFilters();
  const [open, setOpen] = useState(active > 0);
  const campaigns = useMemo(() => [...new Set(leads.map((l) => l.campaign).filter(Boolean))].sort(), [leads]);

  return (
    <div className="mb-4 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={filters.q} onChange={(e) => set({ q: e.target.value })} placeholder={t('common.search')} className="ps-9" aria-label="Filter leads" />
        </div>
        <Button variant={active ? 'secondary' : 'outline'} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <SlidersHorizontal /> <span className="hidden sm:inline">{t('common.filters')}</span>
          {active > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground">{active}</span>}
        </Button>
        {active > 0 && (
          <Button variant="ghost" size="icon" onClick={() => set({ assignee: '', source: '', campaign: '', outcome: '', attempts: '' })} aria-label="Clear filters">
            <X />
          </Button>
        )}
        <div className="ms-auto flex items-center gap-2">{right}</div>
      </div>
      <div className={cn('grid grid-cols-2 gap-2 sm:grid-cols-5', !open && 'hidden')}>
        <Select value={filters.assignee} onChange={(e) => set({ assignee: e.target.value })} aria-label={t('lead.assignee')}>
          <option value="">{t('lead.assignee')}: {t('common.all')}</option>
          <option value="_none">{t('common.unassigned')}</option>
          {boot.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </Select>
        <Select value={filters.source} onChange={(e) => set({ source: e.target.value })} aria-label={t('lead.source')}>
          <option value="">{t('lead.source')}: {t('common.all')}</option>
          <option value="whatsapp">{t('source.whatsapp')}</option>
          <option value="form">{t('source.form')}</option>
          <option value="revendeur">{t('source.revendeur')}</option>
        </Select>
        <Select value={filters.campaign} onChange={(e) => set({ campaign: e.target.value })} aria-label={t('lead.campaign')}>
          <option value="">{t('lead.campaign')}: {t('common.all')}</option>
          {campaigns.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
        <Select value={filters.outcome} onChange={(e) => set({ outcome: e.target.value })} aria-label={t('lead.lastOutcome')}>
          <option value="">{t('lead.lastOutcome')}: {t('common.all')}</option>
          <option value="_none">{t('lead.notCalled')}</option>
          {boot.outcomes.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </Select>
        <Select value={filters.attempts} onChange={(e) => set({ attempts: e.target.value })} aria-label={t('lead.attempts')}>
          <option value="">{t('lead.attempts')}: {t('common.all')}</option>
          <option value="0">0</option>
          <option value="1-2">1–2</option>
          <option value="3+">3+</option>
        </Select>
      </div>
    </div>
  );
}
