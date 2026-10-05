// ── Implementación real — requiere dev build con react-native-ble-plx ─────────
class BluetoothServiceReal {
  async startScan() {}
  async connect(_deviceId) {}
  async disconnect() {}
  async sendAudioCommand(_text) {}
  async scanAndConnect(targetName) {
    throw new Error(`BLE requiere dev build. No disponible para "${targetName}" en Expo Go.`);
  }
  async sendData(_data) {
    return { success: false, latency: null };
  }
  async measureLatency() {
    return null;
  }
}

// ── Mock para Expo Go / desarrollo ───────────────────────────────────────────
class BluetoothServiceMock {
  async scanAndConnect(deviceName) {
    // Simula delay de búsqueda + conexión (~2s)
    return new Promise((resolve) => {
      setTimeout(() => {
        resolve({ id: 'mock-device-001', name: deviceName, rssi: -50 });
      }, 2000);
    });
  }

  async sendData(data) {
    console.log('[BT Mock] Enviando:', data);
    return { success: true, latency: 45 };
  }

  async sendAudioCommand(text) {
    console.log('[BT Mock] Audio cmd →', text);
    return { success: true };
  }

  async measureLatency() {
    // Simula latencia realista: 40–100 ms
    return Math.random() * 60 + 40;
  }

  async disconnect() {
    console.log('[BT Mock] Desconectando');
  }

  async startScan() {}
  async connect(_deviceId) {}
}

// En Expo Go / __DEV__ usa el mock; en dev build real usa BLE
const BluetoothService = __DEV__ ? new BluetoothServiceMock() : new BluetoothServiceReal();

export { BluetoothService };
export default BluetoothService;
