import { toast, ToastOptions } from '../context/ToastContext';
import { envConfig } from '../config/env.config';

export interface StandardNotificationOptions extends Omit<ToastOptions, 'title'> {
  title?: string;
}

/**
 * Standardized notification helper providing consistent feedback for CRUD operations,
 * auth flows, validation errors, and asynchronous actions.
 */
export const notify = {
  success: (title: string, description?: string, options?: Omit<ToastOptions, 'title'>) =>
    toast.success(title, { description, ...options }),

  error: (title: string, description?: string, options?: Omit<ToastOptions, 'title'>) =>
    toast.error(title, { description, ...options }),

  warning: (title: string, description?: string, options?: Omit<ToastOptions, 'title'>) =>
    toast.warning(title, { description, ...options }),

  info: (title: string, description?: string, options?: Omit<ToastOptions, 'title'>) =>
    toast.info(title, { description, ...options }),

  loading: (title: string, description?: string, options?: Omit<ToastOptions, 'title'>) =>
    toast.loading(title, { description, ...options }),

  dismiss: (id?: string) => toast.dismiss(id),

  /**
   * Standard notification for resource creation CRUD actions
   */
  created: (entityName: string, detailName?: string) =>
    toast.success(`${entityName} Created`, {
      description: detailName
        ? `"${detailName}" has been successfully created.`
        : `The new ${entityName.toLowerCase()} record was added.`,
    }),

  /**
   * Standard notification for resource update CRUD actions
   */
  updated: (entityName: string, detailName?: string) =>
    toast.success(`${entityName} Updated`, {
      description: detailName
        ? `Changes to "${detailName}" were saved successfully.`
        : `The ${entityName.toLowerCase()} record was updated.`,
    }),

  /**
   * Standard notification for resource deletion CRUD actions
   */
  deleted: (entityName: string, detailName?: string) =>
    toast.success(`${entityName} Deleted`, {
      description: detailName
        ? `"${detailName}" has been permanently removed.`
        : `The ${entityName.toLowerCase()} record was deleted.`,
    }),

  /**
   * Standard notification for authentication actions
   */
  auth: (action: 'login' | 'logout' | 'reset-password' | 'change-password', customMessage?: string) => {
    switch (action) {
      case 'login':
        return toast.success('Welcome back!', {
          description: customMessage || `You have successfully signed in to ${envConfig.appTitle}.`,
        });
      case 'logout':
        return toast.info('Signed Out', {
          description: customMessage || 'You have been safely signed out of your account.',
        });
      case 'reset-password':
        return toast.success('Password Reset Email Sent', {
          description: customMessage || 'Check your email inbox for instructions to reset your password.',
        });
      case 'change-password':
        return toast.success('Password Changed', {
          description: customMessage || 'Your password has been updated successfully.',
        });
    }
  },

  /**
   * Wraps an asynchronous operation or promise with standardized loading -> success/error toasts
   */
  async: <T>(
    promiseOrFn: Promise<T> | (() => Promise<T>),
    messages: {
      loading: string;
      success: string | ((data: T) => string);
      error?: string | ((err: unknown) => string);
    },
    options?: Omit<ToastOptions, 'title'>
  ): Promise<T> => {
    return toast.promise(
      promiseOrFn,
      {
        loading: messages.loading,
        success: (data) =>
          typeof messages.success === 'function' ? messages.success(data) : messages.success,
        error: (err) =>
          typeof messages.error === 'function'
            ? messages.error(err)
            : typeof messages.error === 'string'
            ? messages.error
            : (err as Error)?.message || 'Operation failed. Please try again.',
      },
      options
    );
  },
};
