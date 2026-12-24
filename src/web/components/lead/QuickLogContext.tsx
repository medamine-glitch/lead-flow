import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { LeadCard } from '@shared/types';

const QuickLogDialog = lazy(() => import('./QuickLogDialog'));

type MiniLead = Pick<LeadCard, 'code' | 'full_name' | 'phone_e164' | 'call_attempts' | 'stage' | 'updated_at'>;

interface Ctx {
  /** Open the call result window (can be closed). */
  openQuickLog: (lead: MiniLead) => void;
  /** Called when "Appeler" is tapped: the result window opens and must be filled before doing anything else. */
  startCall: (lead: MiniLead) => void;
}

const QuickLogCtx = createContext<Ctx>({ openQuickLog: () => {}, startCall: () => {} });

/** A call started and not logged yet survives a reload or the phone app taking over. */
const PENDING_KEY = 'lf_pending_call';
const PENDING_MAX_MS = 12 * 3_600_000;
interface Pending { lead: MiniLead; at: number }

function readPending(): Pending | null {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null') as Pending | null;
    return p && p.lead?.code && Date.now() - p.at < PENDING_MAX_MS ? p : null;
  } catch {
    return null;
  }
}

export function QuickLogProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ lead: MiniLead; startedAt?: number } | null>(() => {
    const p = readPending();
    return p ? { lead: p.lead, startedAt: p.at } : null;
  });
  const openQuickLog = useCallback<Ctx['openQuickLog']>((l) => setState((s) => (s?.startedAt ? s : { lead: l })), []);
  const startCall = useCallback<Ctx['startCall']>((l) => {
    const at = Date.now();
    try {
      localStorage.setItem(PENDING_KEY, JSON.stringify({ lead: l, at }));
    } catch {
      /* private mode: still required while the page is open */
    }
    setState({ lead: l, startedAt: at });
  }, []);
  // another tab logged it: drop the lock here too
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === PENDING_KEY && !e.newValue && setState((s) => (s?.startedAt ? null : s));
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const close = useCallback(() => {
    try {
      localStorage.removeItem(PENDING_KEY);
    } catch {
      /* ignore */
    }
    setState(null);
  }, []);
  const value = useMemo(() => ({ openQuickLog, startCall }), [openQuickLog, startCall]);
  return (
    <QuickLogCtx.Provider value={value}>
      {children}
      <Suspense fallback={null}>{state && <QuickLogDialog key={state.lead.code + (state.startedAt ?? '')} lead={state.lead} startedAt={state.startedAt} onClose={close} />}</Suspense>
    </QuickLogCtx.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useQuickLog() {
  return useContext(QuickLogCtx);
}
