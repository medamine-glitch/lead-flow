import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { Outcome, PublicUser, ReminderRules, Stage, WorkingHours } from '@shared/types';
import { api } from '@/lib/api';

export interface Boot {
  user: PublicUser;
  users: PublicUser[];
  stages: Stage[];
  outcomes: Outcome[];
  settings: {
    timezone: string;
    currency: string;
    quick_replies: string[];
    reminder_rules: ReminderRules;
    working_hours: WorkingHours;
    count_form_leads: boolean;
  };
  vapidPublicKey: string;
}

export function useBootQuery() {
  return useQuery({
    queryKey: ['me'],
    queryFn: () => api<Boot>('/auth/me'),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Boot data with lookup helpers. Only use inside authenticated pages. */
export function useBoot() {
  const { data } = useBootQuery();
  const boot = data!;
  return useMemo(() => {
    const userById = new Map(boot.users.map((u) => [u.id, u]));
    const stageById = new Map(boot.stages.map((s) => [s.id, s]));
    const outcomeById = new Map(boot.outcomes.map((o) => [o.id, o]));
    return {
      ...boot,
      isAdmin: boot.user.role === 'admin',
      userName: (id: string) => userById.get(id)?.name ?? '',
      stage: (id: string) => stageById.get(id),
      outcome: (id: string) => outcomeById.get(id),
    };
  }, [boot]);
}
