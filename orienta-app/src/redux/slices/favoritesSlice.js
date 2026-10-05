import { createSlice } from '@reduxjs/toolkit';

const favoritesSlice = createSlice({
  name: 'favorites',
  initialState: { items: [] },
  reducers: {
    addFavorite(state, action) {
      const exists = state.items.find((f) => f.id === action.payload.id);
      if (!exists) state.items.push(action.payload);
    },
    removeFavorite(state, action) {
      state.items = state.items.filter((f) => f.id !== action.payload);
    },
    loadFavorites(state, action) {
      state.items = action.payload;
    },
  },
});

export const { addFavorite, removeFavorite, loadFavorites } = favoritesSlice.actions;
export default favoritesSlice.reducer;
