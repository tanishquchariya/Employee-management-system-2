import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/*
 * Shared behaviour for modal layers (Dialog, Drawer, mobile nav).
 *
 * - onClose is read through a ref, so a parent re-render (inline handler,
 *   ticking clock, keystroke) never re-runs the open/close effect.
 * - Focus moves into the layer once on open and returns once on close.
 * - Layers form a stack: only the topmost handles Escape and Tab.
 * - Body scroll is locked while any layer is open and restored when the
 *   last one closes.
 */

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const layerStack: symbol[] = [];
let savedBodyOverflow = '';

const lockBody = () => {
  if (layerStack.length === 1) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
};

const unlockBody = () => {
  if (layerStack.length === 0) {
    document.body.style.overflow = savedBodyOverflow;
  }
};

export function useOverlayLayer(
  isOpen: boolean,
  onClose: () => void,
  containerRef: RefObject<HTMLElement | null>
): void {
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!isOpen) return;

    const id = Symbol('overlay-layer');
    layerStack.push(id);
    lockBody();

    const previousFocus = document.activeElement as HTMLElement | null;
    const isTopmost = () => layerStack[layerStack.length - 1] === id;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopmost()) return;

      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }

      const container = containerRef.current;
      if (e.key === 'Tab' && container) {
        const focusables = container.querySelectorAll<HTMLElement>(FOCUSABLE);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        // Focus outside the layer (e.g. Tab before the initial focus landed) is pulled back in.
        if (!container.contains(document.activeElement)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    // Wait a tick so the (possibly animated) container is mounted.
    const focusTimer = window.setTimeout(() => {
      const container = containerRef.current;
      if (!container || container.contains(document.activeElement)) return;
      const firstFocusable = container.querySelector<HTMLElement>(FOCUSABLE);
      (firstFocusable ?? container).focus();
    }, 50);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      const index = layerStack.indexOf(id);
      if (index !== -1) layerStack.splice(index, 1);
      unlockBody();
      if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
        previousFocus.focus();
      }
    };
  }, [isOpen, containerRef]);
}
