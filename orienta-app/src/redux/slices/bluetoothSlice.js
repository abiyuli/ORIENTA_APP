import { createSlice } from '@reduxjs/toolkit';

const bluetoothSlice = createSlice({
  name: 'bluetooth',
  initialState: {
    isConnected: false,
    deviceId: null,
    deviceName: null,
    scanning: false,
    latency: null,
    error: null,
  },
  reducers: {
    setConnected(state, action) {
      state.isConnected = action.payload;
      if (!action.payload) {
        state.latency = null;
      }
    },
    setDeviceInfo(state, action) {
      state.deviceId = action.payload.id ?? null;
      state.deviceName = action.payload.name ?? null;
    },
    setLatency(state, action) {
      state.latency = action.payload;
    },
    setScanning(state, action) {
      state.scanning = action.payload;
    },
    setBluetoothError(state, action) {
      state.error = action.payload;
      state.isConnected = false;
      state.latency = null;
    },
    disconnect(state) {
      state.isConnected = false;
      state.deviceId = null;
      state.deviceName = null;
      state.latency = null;
    },
  },
});

export const {
  setConnected,
  setDeviceInfo,
  setLatency,
  setScanning,
  setBluetoothError,
  disconnect,
} = bluetoothSlice.actions;
export default bluetoothSlice.reducer;
