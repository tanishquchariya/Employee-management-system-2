import { Middleware, UnknownAction } from '@reduxjs/toolkit';

export const auditLoggerMiddleware: Middleware = (_store) => (next) => (action: unknown) => {
  const act = action as UnknownAction & { payload?: unknown };
  if (act.type === 'auth/switchRole') {
    console.info(`[Audit Redux Middleware] User switched active persona role to: "${act.payload}"`);
  }

  if (act.type === 'permissions/updateRolePermissions') {
    const payload = act.payload as { role?: string } | undefined;
    console.info(`[Audit Redux Middleware] Role permissions modified for role: "${payload?.role}"`);
  }

  if (act.type === 'auth/logout/fulfilled') {
    console.info('[Audit Redux Middleware] User session terminated.');
  }

  return next(action);
};
