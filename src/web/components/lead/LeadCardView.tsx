import { CalendarClock, PhoneCall, RotateCcw } from 'lucide-react';
import type { LeadCard } from '@shared/types';
import { formatPhone } from '@shared/phone';
import { Avatar } from '@/components/ui/misc';
import { useBoot } from '@/hooks/useBoot';
import { cn } from '@/lib/utils';
import { FollowupText, OutcomeBadge, SourceIcon } from './bits';

export function LeadCardView({ lead, onOpen, onLogCall, dragging, footer }: { lead: LeadCard; onOpen: () => void; onLogCall?: () => void; dragging?: boolean; footer?: React.ReactNode }) {
  const { userName } = useBoot();
  const assignee = userName(lead.assigned_to);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen();
        if (e.key.toLowerCase() === 'c' && onLogCall) {
          e.stopPropagation();
          onLogCall();
        }
      }}
      className={cn(
        'group relative flex cursor-pointer flex-col gap-2 rounded-2xl border bg-card p-3 text-start shadow-sm transition-all hover:border-primary/40 hover:shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        dragging && 'rotate-1 scale-[1.02] shadow-xl ring-2 ring-primary/40',
      )}
    >
      <div className="flex items-start gap-2.5">
        <Avatar name={lead.full_name || lead.phone_e164} className="size-8 text-[11px]" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{lead.full_name || formatPhone(lead.phone_e164)}</span>
            <SourceIcon source={lead.source} />
            {lead.returned_lead && <RotateCcw className="size-3 text-amber-500" aria-label="returned lead" />}
          </div>
          <p className="truncate text-xs text-muted-foreground">{[lead.campaign, lead.ad_name].filter(Boolean).join(' · ') || formatPhone(lead.phone_e164)}</p>
        </div>
        {lead.unread > 0 && <span className="mt-1 size-2 shrink-0 rounded-full bg-[#25D366]" aria-label="unread messages" />}
      </div>
      {lead.last_note && <p className="line-clamp-2 text-xs text-muted-foreground">“{lead.last_note}”</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        <OutcomeBadge outcome={lead.last_outcome} />
        {lead.call_attempts > 0 && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title="call attempts">
            <PhoneCall className="size-3" /> {lead.call_attempts}
          </span>
        )}
        {lead.next_followup_at && (
          <span className="inline-flex items-center gap-1">
            <CalendarClock className="size-3 text-muted-foreground" />
            <FollowupText iso={lead.next_followup_at} />
          </span>
        )}
        <span className="ms-auto flex items-center gap-1">
          {onLogCall && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onLogCall();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="rounded-lg p-1 text-muted-foreground opacity-100 hover:bg-muted hover:text-primary sm:opacity-0 sm:group-hover:opacity-100"
              aria-label="Log call"
              title="Log call (C)"
            >
              <PhoneCall className="size-3.5" />
            </button>
          )}
          {assignee && <Avatar name={assignee} className="size-5 text-[9px]" />}
        </span>
      </div>
      {footer && (
        <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} className="-mx-3 -mb-3 border-t px-3 py-2">
          {footer}
        </div>
      )}
    </div>
  );
}
