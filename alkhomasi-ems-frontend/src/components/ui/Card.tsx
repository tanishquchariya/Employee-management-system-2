import React from 'react';
import { cn } from '../../lib/utils';

export const Card = React.memo(
  React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    ({ className, onClick, onKeyDown, role, tabIndex, ...props }, ref) => {
      // A clickable card is a control: reachable by Tab, activated by Enter or Space.
      const interactive = typeof onClick === 'function' && role === undefined;
      return (
        <div
          ref={ref}
          className={cn(
            'rounded-xl border bg-card text-card-foreground shadow-xs',
            interactive && 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
            className
          )}
          onClick={onClick}
          role={interactive ? 'button' : role}
          tabIndex={interactive ? tabIndex ?? 0 : tabIndex}
          onKeyDown={(e) => {
            onKeyDown?.(e);
            // Only for the card itself, not a control inside it.
            if (interactive && !e.defaultPrevented && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              onClick?.(e as unknown as React.MouseEvent<HTMLDivElement>);
            }
          }}
          {...props}
        />
      );
    }
  )
);
Card.displayName = 'Card';

export const CardHeader = React.memo(
  React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    ({ className, ...props }, ref) => (
      <div ref={ref} className={cn('flex flex-col space-y-1.5 p-6', className)} {...props} />
    )
  )
);
CardHeader.displayName = 'CardHeader';

export const CardTitle = React.memo(
  React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLHeadingElement>>(
    ({ className, ...props }, ref) => (
      <h3
        ref={ref}
        className={cn('text-lg font-semibold leading-none tracking-tight', className)}
        {...props}
      />
    )
  )
);
CardTitle.displayName = 'CardTitle';

export const CardDescription = React.memo(
  React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(
    ({ className, ...props }, ref) => (
      <p ref={ref} className={cn('text-sm text-muted-foreground', className)} {...props} />
    )
  )
);
CardDescription.displayName = 'CardDescription';

export const CardContent = React.memo(
  React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    ({ className, ...props }, ref) => (
      <div ref={ref} className={cn('p-6 pt-0', className)} {...props} />
    )
  )
);
CardContent.displayName = 'CardContent';

export const CardFooter = React.memo(
  React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    ({ className, ...props }, ref) => (
      <div ref={ref} className={cn('flex items-center p-6 pt-0', className)} {...props} />
    )
  )
);
CardFooter.displayName = 'CardFooter';

