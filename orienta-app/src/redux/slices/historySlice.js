import { createSlice } from '@reduxjs/toolkit';

const MAX_TRIPS = 20;

const historySlice = createSlice({
  name: 'history',
  initialState: {
    trips: [],
    loading: false,
  },
  reducers: {
    addTrip(state, action) {
      // Inserta al inicio y mantiene max 20 viajes
      state.trips = [action.payload, ...state.trips].slice(0, MAX_TRIPS);
    },
    loadHistory(state, action) {
      state.trips = action.payload.slice(0, MAX_TRIPS);
      state.loading = false;
    },
    setHistoryLoading(state, action) {
      state.loading = action.payload;
    },
    removeTrip(state, action) {
      state.trips = state.trips.filter((t) => t.id !== action.payload);
    },
    clearHistory(state) {
      state.trips = [];
    },
  },
});

export const { addTrip, loadHistory, setHistoryLoading, removeTrip, clearHistory } =
  historySlice.actions;
export default historySlice.reducer;
