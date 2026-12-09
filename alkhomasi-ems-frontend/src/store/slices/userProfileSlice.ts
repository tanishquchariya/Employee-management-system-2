import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { RootState } from '../index';

export interface UserProfileUIState {
  isEditing: boolean;
}

const initialState: UserProfileUIState = {
  isEditing: false,
};

export const userProfileSlice = createSlice({
  name: 'userProfile',
  initialState,
  reducers: {
    setIsEditing: (state, action: PayloadAction<boolean>) => {
      state.isEditing = action.payload;
    },
    toggleIsEditing: (state) => {
      state.isEditing = !state.isEditing;
    },
  },
});

export const { setIsEditing, toggleIsEditing } = userProfileSlice.actions;

export const selectIsEditingProfile = (state: RootState) => state.userProfile.isEditing;

export default userProfileSlice.reducer;
