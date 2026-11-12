import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatPhone } from '@shared/phone';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Avatar } from '@/components/ui/misc';
import { applyFilters, useLeads, useOpenLead } from '@/hooks/useLeads';
import { useI18n } from '@/lib/i18n';
import { OutcomeBadge, SourceIcon, StageBadge } from './lead/bits';

export default function SearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useI18n();
  const { data: leads } = useLeads();
  const openLead = useOpenLead();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const results = useMemo(
    () => (q.trim().length < 2 ? [] : applyFilters(leads ?? [], { q, assignee: '', source: '', campaign: '', outcome: '', attempts: '' }).slice(0, 12)),
    [leads, q],
  );
  const go = (code: string) => {
    onOpenChange(false);
    openLead(code);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0 sm:top-24 sm:translate-y-0">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <div className="flex items-center gap-2 border-b px-4">
          <Search className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') setSel((s) => Math.min(s + 1, results.length - 1));
              if (e.key === 'ArrowUp') setSel((s) => Math.max(s - 1, 0));
              if (e.key === 'Enter' && results[sel]) go(results[sel].code);
            }}
            placeholder={t('common.search')}
            className="h-14 flex-1 bg-transparent text-base outline-none"
            aria-label="Search leads by name, phone or code"
          />
        </div>
        <ul className="max-h-[60vh] overflow-y-auto p-2" role="listbox">
          {results.map((l, i) => (
            <li key={l.code} role="option" aria-selected={i === sel}>
              <button onClick={() => go(l.code)} onMouseEnter={() => setSel(i)} className={`flex w-full items-center gap-3 rounded-xl p-2.5 text-start ${i === sel ? 'bg-muted' : ''}`}>
                <Avatar name={l.full_name || l.phone_e164} className="size-8" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    {l.full_name || '—'} <SourceIcon source={l.source} />
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {formatPhone(l.phone_e164)} · {l.code}
                  </span>
                </span>
                <StageBadge stage={l.stage} />
                <OutcomeBadge outcome={l.last_outcome} />
              </button>
            </li>
          ))}
          {q.trim().length >= 2 && results.length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">No lead found</li>}
          {q.trim().length < 2 && <li className="p-6 text-center text-sm text-muted-foreground">Type a name, phone number or code</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
