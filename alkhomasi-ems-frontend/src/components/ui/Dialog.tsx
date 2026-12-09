import React from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button } from './Button';
import { useOverlayLayer } from '../hooks/useOverlayLayer';

export interface DialogProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '4xl';
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '4xl' | string;
  className?: string;
  /** Accessible name when the dialog has no visible title (title=""). */
  ariaLabel?: string;
}

export const Dialog: React.FC<DialogProps> = ({
  isOpen,
  onClose,
  title,
  description,
  children,
  footer,
  maxWidth,
  size,
  className,
  ariaLabel,
}) => {
  const effectiveMaxWidth = (size as DialogProps['maxWidth']) || maxWidth || 'lg';
  const modalRef = React.useRef<HTMLDivElement>(null);
  const generatedId = React.useId();

  useOverlayLayer(isOpen, onClose, modalRef);

  if (!isOpen) return null;

  const widthClassesMap: Record<string, string> = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
    xl: 'max-w-xl',
    '2xl': 'max-w-2xl',
    '4xl': 'max-w-4xl',
  };
  const widthClasses = widthClassesMap[effectiveMaxWidth as string] || 'max-w-lg';
  const titleId = `dialog-title-${generatedId}`;
  const descId = description ? `dialog-desc-${generatedId}` : undefined;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      {/* Backdrop click */}
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />

      {/* Modal Box */}
      <div
        ref={modalRef}
        tabIndex={-1}
        className={cn(
          'relative w-full rounded-xl border bg-card p-6 text-card-foreground shadow-2xl transition-all max-h-[90vh] flex flex-col focus:outline-none',
          widthClasses,
          className
        )}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : ariaLabel}
        aria-describedby={descId}
      >
        {/* Header: an untitled dialog keeps only its close button (no empty heading or rule). */}
        <div className={cn('flex items-start justify-between', title || description ? 'pb-4 border-b' : 'justify-end')}>
          {(title || description) && (
          <div>
            {title && (
              <h2 id={titleId} className="text-xl font-bold tracking-tight">
                {title}
              </h2>
            )}
            {description && (
              <p id={descId} className="text-sm text-muted-foreground mt-0.5">{description}</p>
            )}
          </div>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            className="h-8 w-8 rounded-full hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Content Body */}
        <div className="py-4 overflow-y-auto flex-1">{children}</div>

        {/* Footer */}
        {footer && <div className="pt-4 border-t flex items-center justify-end gap-3">{footer}</div>}
      </div>
    </div>
  );
};
