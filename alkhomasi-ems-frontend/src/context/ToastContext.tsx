import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { CheckCircle2, AlertTriangle, AlertCircle, Info, Loader2, X } from 'lucide-react';
import { cn } from '../lib/utils';

export type ToastType = 'success' | 'error' | 'warning' | 'info' | 'loading';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  title?: string;
  description?: string;
  message?: string;
  type?: ToastType;
  duration?: number;
  id?: string;
  action?: ToastAction;
  onDismiss?: () => void;
}

export interface ToastMessage extends ToastOptions {
  id: string;
  type: ToastType;
  title: string;
  createdAt: number;
}

export interface ToastPromiseMessages<T> {
  loading: string | ToastOptions;
  success: string | ToastOptions | ((data: T) => string | ToastOptions);
  error: string | ToastOptions | ((err: unknown) => string | ToastOptions);
}

// Standalone Toast API Interface
export interface ToastAPI {
  (titleOrOptions: string | ToastOptions, descriptionOrType?: string | ToastType): string;
  success: (titleOrOptions: string | ToastOptions, descriptionOrOptions?: string | Omit<ToastOptions, 'title'>) => string;
  error: (titleOrOptions: string | ToastOptions, descriptionOrOptions?: string | Omit<ToastOptions, 'title'>) => string;
  warning: (titleOrOptions: string | ToastOptions, descriptionOrOptions?: string | Omit<ToastOptions, 'title'>) => string;
  info: (titleOrOptions: string | ToastOptions, descriptionOrOptions?: string | Omit<ToastOptions, 'title'>) => string;
  loading: (titleOrOptions: string | ToastOptions, descriptionOrOptions?: string | Omit<ToastOptions, 'title'>) => string;
  dismiss: (id?: string) => void;
  promise: <T>(
    promise: Promise<T> | (() => Promise<T>),
    msgs: ToastPromiseMessages<T>,
    options?: Omit<ToastOptions, 'title'>
  ) => Promise<T>;
}

export interface ToastContextType {
  toasts: ToastMessage[];
  addToast: (
    toastOrTitle: Omit<ToastMessage, 'id' | 'createdAt'> | ToastOptions | string,
    type?: ToastType,
    description?: string
  ) => string;
  showToast: (
    titleOrMessage: string,
    type?: ToastType,
    description?: string
  ) => string;
  removeToast: (id: string) => void;
  dismissToast: (id?: string) => void;
  toast: ToastAPI;
}

type ToastEvent =
  | { type: 'ADD'; toast: ToastMessage }
  | { type: 'UPDATE'; id: string; toast: Partial<ToastMessage> }
  | { type: 'DISMISS'; id?: string };

type ToastListener = (event: ToastEvent) => void;

class ToastManager {
  private listeners: ToastListener[] = [];

  subscribe(listener: ToastListener) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  emit(event: ToastEvent) {
    this.listeners.forEach((listener) => listener(event));
  }
}

export const toastManager = new ToastManager();

const parseToastArgs = (
  type: ToastType,
  titleOrOptions: string | ToastOptions,
  descriptionOrOptions?: string | Omit<ToastOptions, 'title'>
): ToastMessage => {
  const id =
    typeof titleOrOptions === 'object' && titleOrOptions.id
      ? titleOrOptions.id
      : Math.random().toString(36).substring(2, 10);

  let title = '';
  let description: string | undefined = undefined;
  let duration: number | undefined = type === 'loading' ? Infinity : 4000;
  let action: ToastAction | undefined = undefined;
  let onDismiss: (() => void) | undefined = undefined;

  if (typeof titleOrOptions === 'string') {
    title = titleOrOptions;
    if (typeof descriptionOrOptions === 'string') {
      description = descriptionOrOptions;
    } else if (descriptionOrOptions && typeof descriptionOrOptions === 'object') {
      description = descriptionOrOptions.description || descriptionOrOptions.message;
      if (descriptionOrOptions.duration !== undefined) duration = descriptionOrOptions.duration;
      action = descriptionOrOptions.action;
      onDismiss = descriptionOrOptions.onDismiss;
    }
  } else if (typeof titleOrOptions === 'object') {
    title = titleOrOptions.title || titleOrOptions.message || '';
    description = titleOrOptions.description || (titleOrOptions.title ? titleOrOptions.message : undefined);
    duration =
      titleOrOptions.duration !== undefined
        ? titleOrOptions.duration
        : type === 'loading'
        ? Infinity
        : 4000;
    action = titleOrOptions.action;
    onDismiss = titleOrOptions.onDismiss;
  }

  return {
    id,
    type,
    title: title || (type === 'loading' ? 'Loading...' : 'Notification'),
    description,
    duration,
    createdAt: Date.now(),
    action,
    onDismiss,
  };
};

/** Two toasts report the same thing when any of their texts match. */
export function sharesMessage(a: Pick<ToastMessage, 'title' | 'description'>, b: Pick<ToastMessage, 'title' | 'description'>): boolean {
  const texts = (t: Pick<ToastMessage, 'title' | 'description'>) =>
    [t.title, t.description].filter((s): s is string => Boolean(s && s.trim())).map((s) => s.trim());
  const left = texts(a);
  return texts(b).some((s) => left.includes(s));
}

const TOAST_TYPES: readonly ToastType[] = ['success', 'error', 'warning', 'info', 'loading'];
export const isToastType = (value: unknown): value is ToastType => TOAST_TYPES.includes(value as ToastType);

const createToastMethod = (type: ToastType) => {
  return (
    titleOrOptions: string | ToastOptions,
    descriptionOrOptions?: string | Omit<ToastOptions, 'title'>
  ) => {
    const toastMsg = parseToastArgs(type, titleOrOptions, descriptionOrOptions);
    toastManager.emit({ type: 'ADD', toast: toastMsg });
    return toastMsg.id;
  };
};

export const toast: ToastAPI = Object.assign(
  (titleOrOptions: string | ToastOptions, descriptionOrType?: string | ToastType) => {
    // An options object carries its own type; it was ignored, so every error raised this way showed as info.
    const type: ToastType = isToastType(descriptionOrType)
      ? descriptionOrType
      : typeof titleOrOptions === 'object' && isToastType(titleOrOptions.type)
        ? titleOrOptions.type
        : 'info';

    const desc = typeof descriptionOrType === 'string' && descriptionOrType !== type ? descriptionOrType : undefined;
    const toastMsg = parseToastArgs(type, titleOrOptions, desc);
    toastManager.emit({ type: 'ADD', toast: toastMsg });
    return toastMsg.id;
  },
  {
    success: createToastMethod('success'),
    error: createToastMethod('error'),
    warning: createToastMethod('warning'),
    info: createToastMethod('info'),
    loading: createToastMethod('loading'),
    dismiss: (id?: string) => {
      toastManager.emit({ type: 'DISMISS', id });
    },
    promise: async <T,>(
      promiseOrFn: Promise<T> | (() => Promise<T>),
      msgs: ToastPromiseMessages<T>,
      options?: Omit<ToastOptions, 'title'>
    ): Promise<T> => {
      const loadingOpts = typeof msgs.loading === 'string' ? { title: msgs.loading } : msgs.loading;
      const toastId = toast.loading(loadingOpts.title || 'Loading...', { ...options, ...loadingOpts });

      try {
        const promise = typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn;
        const result = await promise;

        const successRes = typeof msgs.success === 'function' ? msgs.success(result) : msgs.success;
        const successOpts = typeof successRes === 'string' ? { title: successRes } : successRes;

        const updatedToast = parseToastArgs('success', successOpts.title || 'Success', {
          id: toastId,
          duration: 4000,
          ...options,
          ...successOpts,
        });

        toastManager.emit({ type: 'UPDATE', id: toastId, toast: updatedToast });
        return result;
      } catch (err) {
        const errorRes = typeof msgs.error === 'function' ? msgs.error(err) : msgs.error;
        const errorOpts = typeof errorRes === 'string' ? { title: errorRes } : errorRes;

        const updatedToast = parseToastArgs('error', errorOpts.title || 'Error', {
          id: toastId,
          duration: 5000,
          ...options,
          ...errorOpts,
        });

        toastManager.emit({ type: 'UPDATE', id: toastId, toast: updatedToast });
        throw err;
      }
    },
  }
);

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const timersRef = useRef<Map<string, NodeJS.Timeout>>(new Map());

  const clearToastTimer = useCallback((id: string) => {
    if (timersRef.current.has(id)) {
      clearTimeout(timersRef.current.get(id));
      timersRef.current.delete(id);
    }
  }, []);

  const removeToast = useCallback(
    (id: string) => {
      clearToastTimer(id);
      setToasts((prev) => {
        const target = prev.find((t) => t.id === id);
        if (target?.onDismiss) {
          try {
            target.onDismiss();
          } catch {
            // Safe guard against callback error
          }
        }
        return prev.filter((t) => t.id !== id);
      });
    },
    [clearToastTimer]
  );

  const dismissToast = useCallback(
    (id?: string) => {
      if (id) {
        removeToast(id);
      } else {
        timersRef.current.forEach((timer) => clearTimeout(timer));
        timersRef.current.clear();
        setToasts([]);
      }
    },
    [removeToast]
  );

  const scheduleAutoDismiss = useCallback(
    (id: string, duration?: number) => {
      clearToastTimer(id);
      if (duration && duration > 0 && duration !== Infinity) {
        const timer = setTimeout(() => {
          removeToast(id);
        }, duration);
        timersRef.current.set(id, timer);
      }
    },
    [clearToastTimer, removeToast]
  );

  useEffect(() => {
    const activeTimers = timersRef.current;
    const unsubscribe = toastManager.subscribe((event) => {
      if (event.type === 'ADD') {
        const newToast = event.toast;
        setToasts((prev) => {
          // Duplicate Prevention: Avoid adding duplicate identical toasts within 1200ms
          const existingDuplicate = prev.find(
            (t) =>
              t.type === newToast.type &&
              t.title === newToast.title &&
              t.description === newToast.description &&
              Date.now() - t.createdAt < 1200
          );

          if (existingDuplicate) {
            scheduleAutoDismiss(existingDuplicate.id, newToast.duration);
            return prev;
          }

          /*
           * One failure, one toast. The API layer toasts the server's message
           * and the screen then reports the same failure with its own title, so
           * every failed action showed two. The screen's toast (the later, more
           * specific one) replaces the generic one.
           */
          const sameFailure = newToast.type === 'error'
            ? prev.find((t) => t.type === 'error' && Date.now() - t.createdAt < 2000 && sharesMessage(t, newToast))
            : undefined;
          const rest = sameFailure ? prev.filter((t) => t.id !== sameFailure.id) : prev;
          if (sameFailure) clearToastTimer(sameFailure.id);

          const updated = [newToast, ...rest].slice(0, 5); // Max 5 visible
          return updated;
        });

        scheduleAutoDismiss(newToast.id, newToast.duration);
      } else if (event.type === 'UPDATE') {
        const { id, toast: partialToast } = event;
        setToasts((prev) =>
          prev.map((t) => {
            if (t.id === id) {
              const updated = { ...t, ...partialToast };
              scheduleAutoDismiss(id, updated.duration);
              return updated;
            }
            return t;
          })
        );
      } else if (event.type === 'DISMISS') {
        dismissToast(event.id);
      }
    });

    return () => {
      unsubscribe();
      activeTimers.forEach((timer) => clearTimeout(timer));
      activeTimers.clear();
    };
  }, [dismissToast, scheduleAutoDismiss, clearToastTimer]);

  const addToast = useCallback(
    (
      toastOrTitle: Omit<ToastMessage, 'id' | 'createdAt'> | ToastOptions | string,
      typeParam?: ToastType,
      descParam?: string
    ) => {
      if (typeof toastOrTitle === 'string') {
        return toast(toastOrTitle, typeParam || 'info');
      }
      // `addToast({ title, message, type })` is the common call: its type and message are kept.
      const options = toastOrTitle as ToastOptions;
      return toast({
        ...options,
        type: typeParam || (isToastType(options.type) ? options.type : 'info'),
        description: descParam || options.description || (options.title ? options.message : undefined),
      });
    },
    []
  );

  const showToast = useCallback(
    (titleOrMessage: string, typeParam?: ToastType, _descParam?: string) => {
      return toast(titleOrMessage, typeParam || 'info');
    },
    []
  );

  return (
    <ToastContext.Provider
      value={{
        toasts,
        addToast,
        showToast,
        removeToast,
        dismissToast,
        toast,
      }}
    >
      {children}

      {/* Floating Accessible Toast Container */}
      <div
        className="fixed top-4 right-4 sm:top-5 sm:right-5 z-[9999] flex flex-col gap-2.5 max-w-sm w-full pointer-events-none px-4 sm:px-0"
        aria-live="polite"
        aria-label="Notifications"
        role="region"
      >
        {/* CSS enter animation (ems-toast-in), not motion: toasts render on the sign-in pages too. */}
        {toasts.map((t) => {
            const isError = t.type === 'error';

            const icons = {
              success: <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />,
              error: <AlertCircle className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />,
              warning: <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />,
              info: <Info className="h-5 w-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />,
              loading: <Loader2 className="h-5 w-5 text-primary animate-spin shrink-0 mt-0.5" />,
            };

            const borderColors = {
              success: 'border-emerald-500/30 bg-emerald-500/5 dark:bg-emerald-950/20',
              error: 'border-red-500/30 bg-red-500/5 dark:bg-red-950/20',
              warning: 'border-amber-500/30 bg-amber-500/5 dark:bg-amber-950/20',
              info: 'border-blue-500/30 bg-blue-500/5 dark:bg-blue-950/20',
              loading: 'border-primary/30 bg-primary/5 dark:bg-primary/10',
            };

            return (
              <div
                key={t.id}
                role={isError ? 'alert' : 'status'}
                aria-live={isError ? 'assertive' : 'polite'}
                className={cn(
                  'ems-toast-in pointer-events-auto flex items-start gap-3 p-3.5 rounded-xl border bg-card/95 text-card-foreground shadow-lg dark:shadow-2xl backdrop-blur-md relative overflow-hidden transition-all',
                  borderColors[t.type]
                )}
              >
                {icons[t.type]}
                <div className="flex-1 min-w-0 pr-1">
                  <h4 className="text-xs font-bold leading-snug text-foreground">{t.title}</h4>
                  {t.description && (
                    <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed break-words">
                      {t.description}
                    </p>
                  )}
                  {t.action && (
                    <button
                      onClick={t.action.onClick}
                      className="text-xs font-semibold text-primary hover:underline mt-1.5 cursor-pointer block"
                    >
                      {t.action.label}
                    </button>
                  )}
                </div>
                <button
                  onClick={() => removeToast(t.id)}
                  className="text-muted-foreground hover:text-foreground rounded-lg p-1 transition-colors cursor-pointer shrink-0 -mr-1 -mt-1"
                  aria-label="Dismiss notification"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
      </div>
    </ToastContext.Provider>
  );
};

const defaultContext: ToastContextType = {
  toasts: [],
  addToast: (toastOrTitle, type) => {
    if (typeof toastOrTitle === 'string') {
      return toast(toastOrTitle, type || 'info');
    }
    return toast(toastOrTitle as ToastOptions);
  },
  showToast: (titleOrMessage, type) => {
    return toast(titleOrMessage, type || 'info');
  },
  removeToast: (id) => toast.dismiss(id),
  dismissToast: (id) => toast.dismiss(id),
  toast,
};

export const useToast = (): ToastContextType => {
  const context = useContext(ToastContext);
  if (!context) {
    return defaultContext;
  }
  return context;
};
