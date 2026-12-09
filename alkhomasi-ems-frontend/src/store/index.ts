import { configureStore } from '@reduxjs/toolkit';
import authReducer from './slices/authSlice';
import userProfileReducer from './slices/userProfileSlice';
import permissionsReducer from './slices/permissionsSlice';
import sidebarReducer from './slices/sidebarSlice';
import themeReducer from './slices/themeSlice';
import notificationsReducer from './slices/notificationsSlice';
import filtersReducer from './slices/filtersSlice';
import uiReducer from './slices/uiSlice';
import { persistenceMiddleware } from './middleware/persistenceMiddleware';
import { auditLoggerMiddleware } from './middleware/auditLoggerMiddleware';
import { injectStore } from '../config/permissions';

export const store = configureStore({
  reducer: {
    auth: authReducer,
    userProfile: userProfileReducer,
    permissions: permissionsReducer,
    sidebar: sidebarReducer,
    theme: themeReducer,
    notifications: notificationsReducer,
    filters: filtersReducer,
    ui: uiReducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      serializableCheck: false,
    }).concat(persistenceMiddleware, auditLoggerMiddleware),
});

injectStore(store);

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

export * from './selectors';

