import { createSlice } from '@reduxjs/toolkit';

const routeSlice = createSlice({
  name: 'route',
  initialState: {
    selectedRoute: null,
    availableRoutes: [],
    loading: false,
    error: null,
  },
  reducers: {
    setSelectedRoute(state, action) {
      state.selectedRoute = action.payload;
    },
    setAvailableRoutes(state, action) {
      state.availableRoutes = action.payload;
    },
    setLoading(state, action) {
      state.loading = action.payload;
    },
    setError(state, action) {
      state.error = action.payload;
    },
  },
});

export const { setSelectedRoute, setAvailableRoutes, setLoading, setError } = routeSlice.actions;
export default routeSlice.reducer;
