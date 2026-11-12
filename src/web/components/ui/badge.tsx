import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4', {
  variants: {
    variant: {
      default: 'bg-primary/10 text-primary',
      secondary: 'bg-secondary text-secondary-foreground',
      destructive: 'bg-destructive/10 text-destructive',
      warning: 'bg-warning/15 text-amber-700 dark:text-amber-300',
      outline: 'border text-muted-foreground',
    },
  },
  defaultVariants: { variant: 'default' },
});

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {
  color?: string;
}

export function Badge({ className, variant, color, style, ...props }: BadgeProps) {
  const s = color ? { backgroundColor: `${color}1f`, color, ...style } : style;
  return <span className={cn(badgeVariants({ variant: color ? undefined : variant }), className)} style={s} {...props} />;
}
