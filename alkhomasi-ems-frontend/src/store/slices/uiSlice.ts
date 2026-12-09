import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { RootState } from '../index';

export interface UIState {
  modals: Record<string, boolean>;
  globalSearchQuery: string;
  isGlobalSearchOpen: boolean;
  activeTabs: Record<string, string>;
  globalLoading: boolean;
}

const initialState: UIState = {
  modals: {},
  globalSearchQuery: '',
  isGlobalSearchOpen: false,
  activeTabs: {},
  globalLoading: false,
};

export const uiSlice = createSlice({
  name: 'ui',
  initialState,
  reducers: {
    openModal: (state, action: PayloadAction<string>) => {
      state.modals[action.payload] = true;
    },
    closeModal: (state, action: PayloadAction<string>) => {
      state.modals[action.payload] = false;
    },
    toggleModal: (state, action: PayloadAction<string>) => {
      state.modals[action.payload] = !state.modals[action.payload];
    },
    setGlobalSearchQuery: (state, action: PayloadAction<string>) => {
      state.globalSearchQuery = action.payload;
    },
    setIsGlobalSearchOpen: (state, action: PayloadAction<boolean>) => {
      state.isGlobalSearchOpen = action.payload;
    },
    setActiveTab: (state, action: PayloadAction<{ pageKey: string; tabKey: string }>) => {
      state.activeTabs[action.payload.pageKey] = action.payload.tabKey;
    },
    setGlobalLoading: (state, action: PayloadAction<boolean>) => {
      state.globalLoading = action.payload;
    },
  },
});

export const {
  openModal,
  closeModal,
  toggleModal,
  setGlobalSearchQuery,
  setIsGlobalSearchOpen,
  setActiveTab,
  setGlobalLoading,
} = uiSlice.actions;

export const selectUIState = (state: RootState) => state.ui;
export const selectIsModalOpen = (modalKey: string) => (state: RootState) => !!state.ui.modals[modalKey];
export const selectGlobalSearchQuery = (state: RootState) => state.ui.globalSearchQuery;
export const selectIsGlobalSearchOpen = (state: RootState) => state.ui.isGlobalSearchOpen;
export const selectActiveTabForPage = (pageKey: string) => (state: RootState) => state.ui.activeTabs[pageKey];
export const selectGlobalLoading = (state: RootState) => state.ui.globalLoading;

export default uiSlice.reducer;
