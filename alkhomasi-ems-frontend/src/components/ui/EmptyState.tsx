import React from 'react';
import { FolderOpen } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button } from './Button';

export interface EmptyStateProps {
  icon?: React.ComponentType<{ className?: string }> | React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  className?: string;
  compact?: boolean;
}

export const EmptyState: React.FC<EmptyStateProps> = React.memo(({
  icon: iconProp,
  title,
  description,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  className,
  compact = false,
}) => {
  const renderIcon = () => {
    if (!iconProp) {
      return <FolderOpen className="h-7 w-7" />;
    }
    if (React.isValidElement(iconProp)) {
      return iconProp;
    }
    const IconComponent = iconProp as React.ComponentType<{ className?: string }>;
    return <IconComponent className="h-7 w-7" />;
  };

  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center rounded-2xl border border-dashed border-border bg-card/50 p-8 sm:p-12 transition-all',
        compact && 'p-4 sm:p-6',
        className
      )}
    >
      <div className="h-14 w-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-4 shadow-2xs border border-primary/20">
        {renderIcon()}
      </div>

      <h3 className="text-base font-bold text-foreground tracking-tight max-w-md">{title}</h3>

      <p className="text-xs text-muted-foreground mt-1.5 max-w-sm leading-relaxed font-normal">
        {description}
      </p>

      {(actionLabel || secondaryActionLabel) && (
        <div className="flex flex-wrap items-center justify-center gap-2.5 mt-5">
          {actionLabel && onAction && (
            <Button size="sm" onClick={onAction}>
              {actionLabel}
            </Button>
          )}
          {secondaryActionLabel && onSecondaryAction && (
            <Button size="sm" variant="outline" onClick={onSecondaryAction}>
              {secondaryActionLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
});

EmptyState.displayName = 'EmptyState';
