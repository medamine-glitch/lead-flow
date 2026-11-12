import { createContext, lazy, Suspense, useCallback, useContext, useMemo, useState } from 'react';
import type { LeadCard } from '@shared/types';

const QuickLogDialog = lazy(() => import('./QuickLogDialog'));

interface Ctx {
  openQuickLog: (lead: Pick<LeadCard, 'code' | 'full_name' | 'phone_e164' | 'call_attempts' | 'stage' | 'updated_at'>) => void;
}

const QuickLogCtx = createContext<Ctx>({ openQuickLog: () => {} });

export function QuickLogProvider({ children }: { children: React.ReactNode }) {
  const [lead, setLead] = useState<Parameters<Ctx['openQuickLog']>[0] | null>(null);
  const openQuickLog = useCallback<Ctx['openQuickLog']>((l) => setLead(l), []);
  const value = useMemo(() => ({ openQuickLog }), [openQuickLog]);
  return (
    <QuickLogCtx.Provider value={value}>
      {children}
      <Suspense fallback={null}>{lead && <QuickLogDialog lead={lead} onClose={() => setLead(null)} />}</Suspense>
    </QuickLogCtx.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useQuickLog() {
  return useContext(QuickLogCtx);
}
