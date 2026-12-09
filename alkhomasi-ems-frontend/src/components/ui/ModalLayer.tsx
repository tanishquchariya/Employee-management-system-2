import React from 'react';
import { cn } from '../../lib/utils';
import { useOverlayLayer } from '../hooks/useOverlayLayer';

interface ModalLayerProps {
  onClose: () => void;
  /** Accessible name of the dialog. */
  label: string;
  /** Classes for the dialog box itself. */
  className?: string;
  children: React.ReactNode;
}

/**
 * The backdrop and box for a hand-built modal: a dialog role, focus kept
 * inside, Escape closing only the topmost layer. Render it only while open.
 */
export const ModalLayer: React.FC<ModalLayerProps> = ({ onClose, label, className, children }) => {
  const ref = React.useRef<HTMLDivElement>(null);
  useOverlayLayer(true, onClose, ref);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
      <div ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={cn('focus:outline-none', className)}>
        {children}
      </div>
    </div>
  );
};
