import { DndContext, DragOverlay, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { ArrowRightLeft, Columns3, Inbox } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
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
  const small = useIsSmall();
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
      ) : small ? (
        <PhoneBoard columns={columns} onOpen={openLead} onLogCall={openQuickLog} onMove={requestStage} />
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

/** Strict date order: newest lead first (follow-up dates are ignored here; Today lists those). */
function sortKey(l: LeadCard): number {
  return -(new Date(l.created_at).getTime() || 0);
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

/** Phones and small tablets: side-scrolling columns are hard to use, so show one stage at a time. */
function useIsSmall(): boolean {
  const query = '(max-width: 767px)';
  const [small, setSmall] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setSmall(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return small;
}

type Col = { stage: Stage; items: LeadCard[]; hidden: number };

/**
 * Phone Board: stage tabs with counts at the top (sticky), the chosen stage's leads as one full-width
 * list, swipe left/right to change stage, and a "Move to" picker on each card instead of drag and drop.
 * The chosen stage is kept in the URL (?stage=) so it survives opening a lead and coming back.
 */
function PhoneBoard({ columns, onOpen, onLogCall, onMove }: { columns: Col[]; onOpen: (c: string) => void; onLogCall: (l: LeadCard) => void; onMove: (l: LeadCard, to: string) => void }) {
  const [params, setParams] = useSearchParams();
  const firstWithLeads = columns.find((c) => c.items.length > 0)?.stage.id ?? columns[0]?.stage.id;
  const wanted = params.get('stage');
  const current = columns.find((c) => c.stage.id === wanted) ?? columns.find((c) => c.stage.id === firstWithLeads) ?? columns[0];
  const idx = columns.indexOf(current);
  const tabsRef = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  const select = (id: string) => {
    const p = new URLSearchParams(params);
    p.set('stage', id);
    setParams(p, { replace: true });
    window.scrollTo({ top: 0 });
  };

  useEffect(() => {
    tabsRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [current?.stage.id]);

  if (!current) return null;
  const total = current.items.reduce((s, l) => s + (l.deal_value || 0), 0);

  return (
    <div
      onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
      onTouchEnd={(e) => {
        const t0 = touch.current;
        touch.current = null;
        if (!t0) return;
        const dx = e.changedTouches[0].clientX - t0.x;
        const dy = e.changedTouches[0].clientY - t0.y;
        if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        const next = columns[idx + (dx < 0 ? 1 : -1)];
        if (next) select(next.stage.id);
      }}
    >
      <div ref={tabsRef} role="tablist" aria-label="Stages" className="sticky top-14 z-20 -mx-3 mb-3 flex gap-2 overflow-x-auto bg-background/95 px-3 py-2 backdrop-blur scrollbar-none">
        {columns.map((c) => {
          const on = c.stage.id === current.stage.id;
          return (
            <button
              key={c.stage.id}
              role="tab"
              aria-selected={on}
              onClick={() => select(c.stage.id)}
              className={cn('flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors', on ? 'border-transparent bg-primary text-primary-foreground shadow-sm' : 'bg-card text-foreground')}
            >
              <span className="size-2 rounded-full" style={{ backgroundColor: c.stage.color }} />
              {c.stage.name}
              <span className={cn('rounded-full px-1.5 text-xs', on ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground')}>{c.items.length}</span>
            </button>
          );
        })}
      </div>

      <div className="mb-2 flex items-center px-1 text-xs text-muted-foreground">
        <span>
          {current.items.length} lead{current.items.length === 1 ? '' : 's'}
          {total > 0 && <> · {money(total, { compact: true })}</>}
        </span>
        <span className="ms-auto">Swipe to change stage</span>
      </div>

      <div className="flex flex-col gap-2 pb-6">
        {current.items.map((l) => (
          <LeadCardView
            key={l.code}
            lead={l}
            onOpen={() => onOpen(l.code)}
            onLogCall={() => onLogCall(l)}
            footer={
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <ArrowRightLeft className="size-3.5 shrink-0" />
                <span className="shrink-0">Move to</span>
                <select
                  value=""
                  onChange={(e) => e.target.value && onMove(l, e.target.value)}
                  className="h-8 min-w-0 flex-1 rounded-lg border bg-background px-2 text-sm text-foreground"
                  aria-label={`Move ${l.full_name || l.code} to another stage`}
                >
                  <option value="">Choose a stage…</option>
                  {columns
                    .filter((c) => c.stage.id !== l.stage)
                    .map((c) => (
                      <option key={c.stage.id} value={c.stage.id}>
                        {c.stage.name}
                      </option>
                    ))}
                </select>
              </label>
            }
          />
        ))}
        {current.items.length === 0 && (
          <div className="flex flex-col items-center gap-1 rounded-2xl border border-dashed py-10 text-sm text-muted-foreground">
            <Inbox className="size-5" /> No leads in {current.stage.name}
          </div>
        )}
        {current.hidden > 0 && <p className="px-2 py-1 text-center text-xs text-muted-foreground">+{current.hidden} older (use filters or List)</p>}
      </div>
    </div>
  );
}
