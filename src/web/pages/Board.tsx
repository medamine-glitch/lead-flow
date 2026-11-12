import { DndContext, DragOverlay, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { Columns3, Inbox } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { LeadCard, Stage } from '@shared/types';
import { FilterBar } from '@/components/lead/FilterBar';
import { LeadCardView } from '@/components/lead/LeadCardView';
import { useQuickLog } from '@/components/lead/QuickLogContext';
import { useStageDialogs } from '@/components/lead/StageDialogs';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { useBoot } from '@/hooks/useBoot';
import { applyFilters, useLeadFilters, useLeads, useOpenLead } from '@/hooks/useLeads';
import { money } from '@/lib/format';
import { cn } from '@/lib/utils';

const CLOSED_WINDOW_MS = 30 * 86_400_000;

export default function Board() {
  const boot = useBoot();
  const { data: leads, isLoading } = useLeads();
  const { filters, active } = useLeadFilters();
  const openLead = useOpenLead();
  const { openQuickLog } = useQuickLog();
  const { requestStage } = useStageDialogs();
  const [dragId, setDragId] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }));

  const filtered = useMemo(() => applyFilters(leads ?? [], filters), [leads, filters]);
  const columns = useMemo(() => {
    const now = Date.now();
    return boot.stages.map((s) => {
      let items = filtered.filter((l) => l.stage === s.id);
      let hidden = 0;
      if (s.kind !== 'open' && !active && !filters.q) {
        const recent = items.filter((l) => now - new Date(l.updated_at).getTime() < CLOSED_WINDOW_MS);
        hidden = items.length - recent.length;
        items = recent;
      }
      items.sort((a, b) => sortKey(a) - sortKey(b));
      return { stage: s, items, hidden };
    });
  }, [boot.stages, filtered, active, filters.q]);

  const dragged = dragId ? (leads ?? []).find((l) => l.code === dragId) : null;
  const onDragEnd = (e: DragEndEvent) => {
    setDragId(null);
    const lead = (leads ?? []).find((l) => l.code === e.active.id);
    const to = e.over?.id as string | undefined;
    if (lead && to && to !== lead.stage) requestStage(lead, to);
  };

  if (isLoading) {
    return (
      <div className="flex gap-3 overflow-hidden">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[60vh] w-72 shrink-0" />
        ))}
      </div>
    );
  }

  return (
    <div>
      <FilterBar leads={leads ?? []} right={<span className="hidden text-sm text-muted-foreground sm:inline">{filtered.length} leads</span>} />
      {(leads ?? []).length === 0 ? (
        <EmptyState icon={Columns3} title="No leads yet" hint="Leads appear here as soon as someone sends a WhatsApp message or submits your form. Press N to add one manually." />
      ) : (
        <DndContext sensors={sensors} onDragStart={(e) => setDragId(String(e.active.id))} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)}>
          <div className="-mx-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-3 pb-4 lg:mx-0 lg:px-0">
            {columns.map((col) => (
              <Column key={col.stage.id} stage={col.stage} items={col.items} hidden={col.hidden} onOpen={openLead} onLogCall={openQuickLog} />
            ))}
          </div>
          <DragOverlay>{dragged ? <LeadCardView lead={dragged} onOpen={() => {}} dragging /> : null}</DragOverlay>
        </DndContext>
      )}
    </div>
  );
}

/** Overdue follow-ups first, then soonest follow-up, then newest. */
function sortKey(l: LeadCard): number {
  if (l.next_followup_at) return new Date(l.next_followup_at).getTime();
  return 8.64e15 - new Date(l.created_at).getTime();
}

function Column({ stage, items, hidden, onOpen, onLogCall }: { stage: Stage; items: LeadCard[]; hidden: number; onOpen: (c: string) => void; onLogCall: (l: LeadCard) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const total = items.reduce((s, l) => s + (l.deal_value || 0), 0);
  return (
    <section
      ref={setNodeRef}
      className={cn('flex w-[85vw] shrink-0 snap-start flex-col rounded-3xl bg-muted/60 p-2 transition-colors sm:w-72', isOver && 'bg-accent ring-2 ring-primary/30')}
      aria-label={stage.name}
    >
      <header className="flex items-center gap-2 px-2 pb-2 pt-1">
        <span className="size-2.5 rounded-full" style={{ backgroundColor: stage.color }} />
        <h2 className="text-sm font-semibold">{stage.name}</h2>
        <span className="rounded-full bg-card px-2 text-xs text-muted-foreground">{items.length}</span>
        {total > 0 && <span className="ms-auto text-xs text-muted-foreground">{money(total, { compact: true })}</span>}
      </header>
      <div className="flex max-h-[calc(100dvh-14rem)] flex-col gap-2 overflow-y-auto p-0.5 scrollbar-thin">
        {items.map((l) => (
          <Draggable key={l.code} lead={l} onOpen={() => onOpen(l.code)} onLogCall={() => onLogCall(l)} />
        ))}
        {items.length === 0 && (
          <div className="flex flex-col items-center gap-1 rounded-2xl border border-dashed py-8 text-xs text-muted-foreground">
            <Inbox className="size-4" /> Drop here
          </div>
        )}
        {hidden > 0 && <p className="px-2 py-1 text-center text-[11px] text-muted-foreground">+{hidden} older (use filters or List)</p>}
      </div>
    </section>
  );
}

function Draggable({ lead, onOpen, onLogCall }: { lead: LeadCard; onOpen: () => void; onLogCall: () => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: lead.code });
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} className={cn('touch-pan-y', isDragging && 'opacity-30')}>
      <LeadCardView lead={lead} onOpen={onOpen} onLogCall={onLogCall} />
    </div>
  );
}
