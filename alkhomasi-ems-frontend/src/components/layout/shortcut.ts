/** The search shortcut as this platform writes it: ⌘K on Apple devices, Ctrl K elsewhere. */
export const searchShortcutLabel =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K';
