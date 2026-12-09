import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button } from './Button';
import { useOverlayLayer } from '../hooks/useOverlayLayer';

export interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  position?: 'right' | 'left' | 'bottom';
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'full';
}

export const Drawer: React.FC<DrawerProps> = ({
  isOpen,
  onClose,
  title,
  description,
  position = 'right',
  children,
  footer,
  width = 'md',
}) => {
  const drawerRef = React.useRef<HTMLDivElement>(null);

  useOverlayLayer(isOpen, onClose, drawerRef);

  const widthClasses = {
    sm: 'w-72 max-w-[85vw]',
    md: 'w-96 max-w-[90vw]',
    lg: 'w-[28rem] max-w-[95vw]',
    xl: 'w-[36rem] max-w-[98vw]',
    '2xl': 'w-[52rem] max-w-[98vw]',
    full: 'w-full max-w-full',
  }[width];

  const variants = {
    right: {
      hidden: { x: '100%' },
      visible: { x: 0 },
      exit: { x: '100%' },
    },
    left: {
      hidden: { x: '-100%' },
      visible: { x: 0 },
      exit: { x: '-100%' },
    },
    bottom: {
      hidden: { y: '100%' },
      visible: { y: 0 },
      exit: { y: '100%' },
    },
  }[position];

  const drawerPositionClasses = {
    right: 'fixed top-0 right-0 bottom-0 z-50 h-full border-l',
    left: 'fixed top-0 left-0 bottom-0 z-50 h-full border-r',
    bottom: 'fixed bottom-0 left-0 right-0 z-50 max-h-[85vh] rounded-t-2xl border-t',
  }[position];

  const generatedId = React.useId();
  const titleId = `drawer-title-${generatedId}`;
  const descId = description ? `drawer-desc-${generatedId}` : undefined;

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs cursor-pointer"
            onClick={onClose}
            aria-hidden="true"
          />

          {/* Sliding Panel */}
          <motion.div
            ref={drawerRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descId}
            initial={variants.hidden}
            animate={variants.visible}
            exit={variants.exit}
            transition={{ type: 'spring', damping: 25, stiffness: 280 }}
            className={cn(
              'bg-card text-card-foreground shadow-2xl flex flex-col border-border relative z-10 focus:outline-none',
              drawerPositionClasses,
              position !== 'bottom' && widthClasses
            )}
          >
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-border/80 flex items-start justify-between bg-muted/20">
              <div>
                <h3 id={titleId} className="text-base font-bold text-foreground tracking-tight">{title}</h3>
                {description && (
                  <p id={descId} className="text-xs text-muted-foreground mt-0.5">{description}</p>
                )}
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={onClose}
                className="h-8 w-8 rounded-full hover:bg-muted shrink-0 focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Close drawer"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            {/* Scrollable Content Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">{children}</div>

            {/* Footer */}
            {footer && (
              <div className="p-4 border-t border-border/80 bg-muted/10 flex items-center justify-end gap-2 shrink-0">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
