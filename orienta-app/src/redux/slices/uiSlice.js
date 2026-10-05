import { createSlice } from '@reduxjs/toolkit';

const uiSlice = createSlice({
  name: 'ui',
  initialState: {
    isOffline: false,
    theme: 'light',
  },
  reducers: {
    setOffline(state, action) {
      state.isOffline = action.payload;
    },
    setTheme(state, action) {
      state.theme = action.payload;
    },
  },
});

export const { setOffline, setTheme } = uiSlice.actions;
export default uiSlice.reducer;
