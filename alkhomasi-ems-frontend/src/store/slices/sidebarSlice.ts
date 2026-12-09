import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { RootState } from '../index';

export interface SidebarState {
  isCollapsed: boolean;
  isMobileOpen: boolean;
  activeCategory: string | null;
  hoveredItem: string | null;
}

const initialState: SidebarState = {
  isCollapsed: false,
  isMobileOpen: false,
  activeCategory: null,
  hoveredItem: null,
};

export const sidebarSlice = createSlice({
  name: 'sidebar',
  initialState,
  reducers: {
    toggleSidebar: (state) => {
      state.isCollapsed = !state.isCollapsed;
    },
    setSidebarCollapsed: (state, action: PayloadAction<boolean>) => {
      state.isCollapsed = action.payload;
    },
    toggleMobileSidebar: (state) => {
      state.isMobileOpen = !state.isMobileOpen;
    },
    setMobileSidebarOpen: (state, action: PayloadAction<boolean>) => {
      state.isMobileOpen = action.payload;
    },
    setActiveCategory: (state, action: PayloadAction<string | null>) => {
      state.activeCategory = action.payload;
    },
    setHoveredItem: (state, action: PayloadAction<string | null>) => {
      state.hoveredItem = action.payload;
    },
  },
});

export const {
  toggleSidebar,
  setSidebarCollapsed,
  toggleMobileSidebar,
  setMobileSidebarOpen,
  setActiveCategory,
  setHoveredItem,
} = sidebarSlice.actions;

export const selectSidebarState = (state: RootState) => state.sidebar;
export const selectIsSidebarCollapsed = (state: RootState) => state.sidebar.isCollapsed;
export const selectIsMobileSidebarOpen = (state: RootState) => state.sidebar.isMobileOpen;
export const selectActiveSidebarCategory = (state: RootState) => state.sidebar.activeCategory;

export default sidebarSlice.reducer;
