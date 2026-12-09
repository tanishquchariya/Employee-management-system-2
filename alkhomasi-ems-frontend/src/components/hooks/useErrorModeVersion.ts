import { useEffect, useState } from 'react';

/** Fired by the Header's dev-only "Simulate errors" toggle. */
export const ERROR_MODE_TOGGLED_EVENT = 'ems-error-mode-toggled';

/**
 * A counter that increments whenever simulated-error mode is toggled. Pages
 * put it in their query keys so the toggle refetches the visible data.
 */
export function useErrorModeVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const handleToggle = () => setVersion((prev) => prev + 1);
    window.addEventListener(ERROR_MODE_TOGGLED_EVENT, handleToggle);
    return () => window.removeEventListener(ERROR_MODE_TOGGLED_EVENT, handleToggle);
  }, []);
  return version;
}
