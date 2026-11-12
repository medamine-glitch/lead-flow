import { ArrowDownUp, Download, LayoutList, PhoneCall } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { LeadCard } from '@shared/types';
import { formatPhone } from '@shared/phone';
import { FilterBar } from '@/components/lead/FilterBar';
import { FollowupText, OutcomeBadge, SourceIcon, StageBadge } from '@/components/lead/bits';
import { useQuickLog } from '@/components/lead/QuickLogContext';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Avatar, EmptyState, Skeleton } from '@/components/ui/misc';
import { useBoot } from '@/hooks/useBoot';
import { applyFilters, useLeadFilters, useLeads, useOpenLead } from '@/hooks/useLeads';
import { dateOnly, money } from '@/lib/format';
import { useI18n, type TKey } from '@/lib/i18n';

type SortKey = 'full_name' | 'stage' | 'call_attempts' | 'next_followup_at' | 'created_at' | 'deal_value';

export default function ListView() {
  const { t } = useI18n();
  const boot = useBoot();
  const { data: leads, isLoading } = useLeads();
  const { filters } = useLeadFilters();
  const openLead = useOpenLead();
  const { openQuickLog } = useQuickLog();
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'created_at', dir: -1 });
  const [limit, setLimit] = useState(100);

  const rows = useMemo(() => {
    const f = applyFilters(leads ?? [], filters);
    const stageOrder = new Map(boot.stages.map((s) => [s.id, s.order]));
    return f.sort((a, b) => {
      const k = sort.key;
      const av = k === 'stage' ? stageOrder.get(a.stage) ?? 0 : a[k];
      const bv = k === 'stage' ? stageOrder.get(b.stage) ?? 0 : b[k];
      if (k === 'next_followup_at' && (!av || !bv)) return av ? -1 : bv ? 1 : 0;
      return (av < bv ? -1 : av > bv ? 1 : 0) * sort.dir;
    });
  }, [leads, filters, sort, boot.stages]);

  const th = (key: SortKey, label: TKey) => (
    <th className="px-3 py-2 text-start font-medium">
      <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }))}>
        {t(label)} {sort.key === key && <ArrowDownUp className="size-3" />}
      </button>
    </th>
  );

  if (isLoading) return <Skeleton className="h-96 w-full" />;

  return (
    <div>
      <FilterBar
        leads={leads ?? []}
        right={
          <Button variant="outline" asChild>
            <a href="/api/leads/export.csv" download>
              <Download /> <span className="hidden sm:inline">{t('common.export')}</span>
            </a>
          </Button>
        }
      />
      {rows.length === 0 ? (
        <EmptyState icon={LayoutList} title="No leads match" hint="Try clearing the filters." />
      ) : (
        <>
          {/* Mobile: compact rows */}
          <div className="flex flex-col gap-2 md:hidden">
            {rows.slice(0, limit).map((l) => (
              <MobileRow key={l.code} lead={l} onOpen={() => openLead(l.code)} />
            ))}
          </div>
          {/* Desktop: table */}
          <Card className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead className="border-b text-xs text-muted-foreground">
                <tr>
                  {th('full_name', 'lead.name')}
                  <th className="px-3 py-2 text-start font-medium">{t('lead.phone')}</th>
                  {th('stage', 'lead.stage')}
                  <th className="px-3 py-2 text-start font-medium">{t('lead.lastOutcome')}</th>
                  {th('call_attempts', 'lead.attempts')}
                  {th('next_followup_at', 'lead.nextFollowup')}
                  <th className="px-3 py-2 text-start font-medium">{t('lead.campaign')}</th>
                  <th className="px-3 py-2 text-start font-medium">{t('lead.assignee')}</th>
                  {th('deal_value', 'lead.dealValue')}
                  {th('created_at', 'lead.created')}
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, limit).map((l) => (
                  <tr key={l.code} className="cursor-pointer border-b last:border-0 hover:bg-muted/50" onClick={() => openLead(l.code)}>
                    <td className="px-3 py-2">
                      <span className="flex items-center gap-2 font-medium">
                        <SourceIcon source={l.source} /> {l.full_name || '—'}
                      </span>
                    </td>
                    <td className="tabular whitespace-nowrap px-3 py-2 text-muted-foreground">{formatPhone(l.phone_e164)}</td>
                    <td className="px-3 py-2">
                      <StageBadge stage={l.stage} />
                    </td>
                    <td className="px-3 py-2">
                      <OutcomeBadge outcome={l.last_outcome} />
                    </td>
                    <td className="tabular px-3 py-2">{l.call_attempts}</td>
                    <td className="px-3 py-2">
                      <FollowupText iso={l.next_followup_at} />
                    </td>
                    <td className="max-w-40 truncate px-3 py-2 text-muted-foreground">{l.campaign}</td>
                    <td className="px-3 py-2 text-muted-foreground">{boot.userName(l.assigned_to)}</td>
                    <td className="tabular px-3 py-2">{l.deal_value ? money(l.deal_value) : ''}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{dateOnly(l.created_at)}</td>
                    <td className="px-2">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t('lead.logCall')}
                        onClick={(e) => {
                          e.stopPropagation();
                          openQuickLog(l);
                        }}
                      >
                        <PhoneCall />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          {rows.length > limit && (
            <div className="mt-3 text-center">
              <Button variant="outline" onClick={() => setLimit((n) => n + 200)}>
                Show more ({rows.length - limit})
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function MobileRow({ lead, onOpen }: { lead: LeadCard; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="flex items-center gap-3 rounded-2xl border bg-card p-3 text-start">
      <Avatar name={lead.full_name || lead.phone_e164} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <span className="truncate">{lead.full_name || formatPhone(lead.phone_e164)}</span> <SourceIcon source={lead.source} />
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-1.5">
          <StageBadge stage={lead.stage} />
          <OutcomeBadge outcome={lead.last_outcome} />
          <FollowupText iso={lead.next_followup_at} />
        </span>
      </span>
    </button>
  );
}
