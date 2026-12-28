import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import type { Lead, LeadCard } from '@shared/types';
import { api, ApiError } from '@/lib/api';

export const POLL_MS = 25_000;

export function useLeads() {
  return useQuery({
    queryKey: ['leads'],
    queryFn: () => api<{ leads: LeadCard[] }>('/leads').then((r) => r.leads),
    refetchInterval: POLL_MS,
  });
}

export type LeadPatch = Partial<Pick<Lead, 'full_name' | 'email' | 'city' | 'service_interest' | 'campaign' | 'stage' | 'assigned_to' | 'deal_value' | 'lost_reason' | 'archived' | 'surface'>>;

/** Optimistic lead update (board + drawer caches), rolled back on error. */
export function useUpdateLead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ code, patch, expected }: { code: string; patch: LeadPatch; expected?: string }) =>
      api<{ lead: Lead; conflicts: string[] }>(`/leads/${code}`, { method: 'PATCH', body: { ...patch, expected_updated_at: expected } }),
    onMutate: async ({ code, patch }) => {
      await qc.cancelQueries({ queryKey: ['leads'] });
      const prev = qc.getQueryData<LeadCard[]>(['leads']);
      qc.setQueryData<LeadCard[]>(['leads'], (old) => old?.map((l) => (l.code === code ? { ...l, ...patch } : l)));
      return { prev };
    },
    onError: (e, _v, c) => {
      if (c?.prev) qc.setQueryData(['leads'], c.prev);
      toast.error(e instanceof ApiError ? e.message : 'Update failed');
    },
    onSuccess: (res) => {
      if (res.conflicts.length) toast.info(`Someone else edited this lead (${res.conflicts.join(', ')}). Changes were merged.`);
    },
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['lead', v.code] });
      qc.invalidateQueries({ queryKey: ['today'] });
      qc.invalidateQueries({ queryKey: ['goals'] });
      qc.invalidateQueries({ queryKey: ['resellers'] });
    },
  });
}

export interface LeadFilters {
  q: string;
  assignee: string;
  source: string;
  campaign: string;
  outcome: string;
  attempts: string; // '', '0', '1-2', '3+'
}

const KEYS: Record<keyof LeadFilters, string> = { q: 'q', assignee: 'a', source: 's', campaign: 'c', outcome: 'o', attempts: 'n' };

export function useLeadFilters() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => {
    const f = {} as LeadFilters;
    for (const [k, p] of Object.entries(KEYS)) f[k as keyof LeadFilters] = params.get(p) ?? '';
    return f;
  }, [params]);
  const set = useCallback(
    (patch: Partial<LeadFilters>) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of Object.entries(patch)) {
        const p = KEYS[k as keyof LeadFilters];
        if (v) next.set(p, v);
        else next.delete(p);
      }
      setParams(next, { replace: true });
    },
    [params, setParams],
  );
  const active = Object.entries(filters).filter(([k, v]) => k !== 'q' && v).length;
  return { filters, set, active };
}

export function applyFilters(leads: LeadCard[], f: LeadFilters): LeadCard[] {
  const q = f.q.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  return leads.filter((l) => {
    if (f.assignee && (f.assignee === '_none' ? l.assigned_to !== '' : l.assigned_to !== f.assignee)) return false;
    if (f.source && l.source !== f.source) return false;
    if (f.campaign && l.campaign !== f.campaign) return false;
    if (f.outcome && (f.outcome === '_none' ? l.last_outcome !== '' : l.last_outcome !== f.outcome)) return false;
    if (f.attempts === '0' && l.call_attempts !== 0) return false;
    if (f.attempts === '1-2' && (l.call_attempts < 1 || l.call_attempts > 2)) return false;
    if (f.attempts === '3+' && l.call_attempts < 3) return false;
    if (q) {
      const hay = `${l.full_name} ${l.code} ${l.city} ${l.campaign}`.toLowerCase();
      if (!hay.includes(q) && !(qDigits.length >= 3 && l.phone_e164.includes(qDigits))) return false;
    }
    return true;
  });
}

export function useOpenLead() {
  const [params, setParams] = useSearchParams();
  return useCallback(
    (code: string) => {
      const p = new URLSearchParams(params);
      p.set('lead', code);
      setParams(p);
    },
    [params, setParams],
  );
}
