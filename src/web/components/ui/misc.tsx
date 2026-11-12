import type { LucideIcon } from 'lucide-react';
import { cn, hueOf, initials } from '@/lib/utils';

export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('animate-pulse rounded-xl bg-muted', className)} {...props} />;
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  const h = hueOf(name || '?');
  return (
    <span
      aria-hidden
      className={cn('inline-flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold', className)}
      style={{ backgroundColor: `hsl(${h} 70% 90%)`, color: `hsl(${h} 55% 28%)` }}
    >
      {initials(name || '?')}
    </span>
  );
}

export function EmptyState({ icon: Icon, title, hint, action }: { icon: LucideIcon; title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed p-10 text-center">
      <div className="rounded-2xl bg-accent p-3 text-accent-foreground">
        <Icon className="size-6" />
      </div>
      <p className="font-medium">{title}</p>
      {hint && <p className="max-w-sm text-sm text-muted-foreground">{hint}</p>}
      {action}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cn('inline-block size-4 animate-spin rounded-full border-2 border-current border-t-transparent', className)} aria-label="loading" />;
}
