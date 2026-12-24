import { FileText, MessageCircle, Store, UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useBoot } from '@/hooks/useBoot';
import { relative } from '@/lib/format';
import { cn } from '@/lib/utils';

export function SourceIcon({ source, className }: { source: string; className?: string }) {
  const Icon = source === 'whatsapp' ? MessageCircle : source === 'form' ? FileText : source === 'revendeur' ? Store : UserPlus;
  return <Icon className={cn('size-3.5', source === 'whatsapp' ? 'text-[#25D366]' : 'text-muted-foreground', className)} aria-label={source} />;
}

export function OutcomeBadge({ outcome }: { outcome: string }) {
  const { outcome: get } = useBoot();
  if (!outcome) return null;
  const o = get(outcome);
  return <Badge color={o?.color ?? '#64748b'}>{o?.label ?? outcome}</Badge>;
}

export function StageBadge({ stage }: { stage: string }) {
  const { stage: get } = useBoot();
  const s = get(stage);
  return <Badge color={s?.color ?? '#64748b'}>{s?.name ?? stage}</Badge>;
}

export function isOverdue(iso: string, now = Date.now()): boolean {
  return !!iso && new Date(iso).getTime() < now;
}

export function FollowupText({ iso, className }: { iso: string; className?: string }) {
  if (!iso) return null;
  const overdue = isOverdue(iso);
  return <span className={cn('tabular text-xs', overdue ? 'font-medium text-destructive' : 'text-muted-foreground', className)}>{relative(iso)}</span>;
}

export function waLink(phone: string, text?: string): string {
  return `https://wa.me/${phone.replace(/\D/g, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}
