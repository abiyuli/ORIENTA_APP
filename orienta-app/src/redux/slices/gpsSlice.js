import { createSlice } from '@reduxjs/toolkit';

const gpsSlice = createSlice({
  name: 'gps',
  initialState: {
    location: null,
    nearestStation: null,
    loading: false,
    error: null,
    lastKnownLocation: null,
    isTracking: false,
    accuracy: null,
  },
  reducers: {
    setLocation(state, action) {
      state.location = action.payload;
      state.lastKnownLocation = action.payload;
      state.accuracy = action.payload.accuracy ?? null;
      state.error = null;
    },
    setNearestStation(state, action) {
      state.nearestStation = action.payload;
    },
    setLocationError(state, action) {
      state.error = action.payload;
      state.loading = false;
    },
    setGPSError(state, action) {
      state.error = action.payload;
      state.loading = false;
      state.isTracking = false;
    },
    setLoading(state, action) {
      state.loading = action.payload;
    },
    setTracking(state, action) {
      state.isTracking = action.payload;
    },
    clearError(state) {
      state.error = null;
    },
  },
});

export const {
  setLocation,
  setNearestStation,
  setLocationError,
  setGPSError,
  setLoading,
  setTracking,
  clearError,
} = gpsSlice.actions;
export default gpsSlice.reducer;
