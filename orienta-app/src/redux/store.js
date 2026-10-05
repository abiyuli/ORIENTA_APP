import { configureStore } from '@reduxjs/toolkit';
import gpsReducer from './slices/gpsSlice';
import uiReducer from './slices/uiSlice';
import routeReducer from './slices/routeSlice';
import bluetoothReducer from './slices/bluetoothSlice';
import historyReducer from './slices/historySlice';
import favoritesReducer from './slices/favoritesSlice';
import auraReducer from './slices/auraSlice';
import { persistMiddleware } from './middleware/persistMiddleware';
import { bluetoothMiddleware } from './middleware/bluetoothMiddleware';

export const store = configureStore({
  reducer: {
    gps: gpsReducer,
    ui: uiReducer,
    route: routeReducer,
    bluetooth: bluetoothReducer,
    history: historyReducer,
    favorites: favoritesReducer,
    aura: auraReducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({ serializableCheck: false }).concat(
      persistMiddleware,
      bluetoothMiddleware
    ),
});

export default store;
