import React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2',
  {
    variants: {
      variant: {
        default: 'bg-primary/10 text-primary border border-primary/20',
        secondary: 'bg-secondary text-secondary-foreground',
        // 700-weight text on the tint meets WCAG AA (4.5:1) for small text; the 600 weight did not.
        destructive: 'bg-destructive/10 text-red-700 dark:text-red-400 border border-destructive/20',
        success: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20',
        warning: 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/20',
        info: 'bg-sky-500/10 text-sky-700 dark:text-sky-400 border border-sky-500/20',
        outline: 'text-foreground border border-input',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {
  children?: React.ReactNode;
  className?: string;
  key?: React.Key;
}

export const Badge = React.memo(({ className, variant, ...props }: BadgeProps) => {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
});

Badge.displayName = 'Badge';

