import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { NotificationFilters } from '../../types/notification';
import type { RootState } from '../index';

export interface NotificationsUIState {
  filters: NotificationFilters;
}

const defaultFilters: NotificationFilters = {
  search: '',
  category: 'all',
  status: 'all',
  priority: 'all',
};

const initialState: NotificationsUIState = {
  filters: defaultFilters,
};

export const notificationsSlice = createSlice({
  name: 'notifications',
  initialState,
  reducers: {
    setNotificationFilters: (state, action: PayloadAction<NotificationFilters>) => {
      state.filters = action.payload;
    },
    updateNotificationFilters: (state, action: PayloadAction<Partial<NotificationFilters>>) => {
      state.filters = { ...state.filters, ...action.payload };
    },
  },
});

export const { setNotificationFilters, updateNotificationFilters } = notificationsSlice.actions;

export const selectNotificationFilters = (state: RootState) => state.notifications.filters;

export default notificationsSlice.reducer;
