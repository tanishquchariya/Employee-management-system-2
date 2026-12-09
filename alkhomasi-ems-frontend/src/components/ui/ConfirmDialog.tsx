import React from 'react';
import { AlertTriangle, AlertCircle, Info, HelpCircle, Loader2 } from 'lucide-react';
import { Dialog } from './Dialog';
import { Button } from './Button';
import { cn } from '../../lib/utils';

export type ConfirmVariant = 'danger' | 'warning' | 'info' | 'primary';

export interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  variant?: ConfirmVariant;
  isLoading?: boolean;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  variant = 'primary',
  isLoading = false,
}) => {
  const handleConfirm = async () => {
    await onConfirm();
  };

  const icons = {
    danger: <AlertTriangle className="h-6 w-6 text-destructive shrink-0" />,
    warning: <AlertCircle className="h-6 w-6 text-amber-500 dark:text-amber-400 shrink-0" />,
    info: <Info className="h-6 w-6 text-blue-500 shrink-0" />,
    primary: <HelpCircle className="h-6 w-6 text-primary shrink-0" />,
  };

  const iconBg = {
    danger: 'bg-destructive/10 text-destructive',
    warning: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    info: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
    primary: 'bg-primary/10 text-primary',
  };

  const buttonVariants = {
    danger: 'destructive' as const,
    warning: 'outline' as const,
    info: 'primary' as const,
    primary: 'primary' as const,
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={isLoading ? () => {} : onClose}
      title=""
      ariaLabel={title}
      maxWidth="md"
    >
      <div className="flex flex-col sm:flex-row items-start gap-4">
        <div className={cn('p-3 rounded-xl shrink-0', iconBg[variant])}>
          {icons[variant]}
        </div>
        <div className="space-y-2 flex-1">
          <h3 className="text-lg font-bold text-foreground leading-snug">{title}</h3>
          <div className="text-sm text-muted-foreground leading-relaxed">{description}</div>
        </div>
      </div>

      <div className="mt-6 flex items-center justify-end gap-3 pt-4 border-t">
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={isLoading}
        >
          {cancelText}
        </Button>
        <Button
          type="button"
          variant={buttonVariants[variant]}
          onClick={handleConfirm}
          disabled={isLoading}
          className={cn(variant === 'warning' && 'bg-amber-600 hover:bg-amber-700 text-white border-none')}
        >
          {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {confirmText}
        </Button>
      </div>
    </Dialog>
  );
};
