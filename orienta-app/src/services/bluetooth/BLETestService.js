// BleManager se importa de forma lazy dentro de BLETestServiceReal para que
// el módulo nativo react-native-ble-plx no se cargue en Expo Go.
// ── Nordic UART Service (NUS) — usar estos mismos UUIDs en el script del Pi ──
export const NUS_SERVICE_UUID = '6E400001-B5A3-F393-E0A9-E50E24DCCA9E';
export const NUS_RX_UUID      = '6E400002-B5A3-F393-E0A9-E50E24DCCA9E'; // Phone → Pi (write)
export const NUS_TX_UUID      = '6E400003-B5A3-F393-E0A9-E50E24DCCA9E'; // Pi → Phone (notify)

export const DEVICE_NAME  = 'ORIENTA-PI';

// ── Cambiar a true para probar con el Raspberry Pi real (requiere dev build) ──
const FORCE_REAL_BLE = false;
const SCAN_TIMEOUT_MS     = 10_000;
const delay               = (ms) => new Promise((r) => setTimeout(r, ms));

// ── MOCK — simula Raspberry Pi respondiendo ──────────────────────────────────
class BLETestServiceMock {
  constructor() {
    this._onMessage  = null;
    this._hbInterval = null;
    this._rssiInterval = null;
    this._hbCount    = 0;
    this._rssi       = -52;
  }

  async scan(onDeviceFound) {
    await delay(1500);
    const device = { id: 'mock-pi-001', name: DEVICE_NAME, rssi: this._rssi };
    onDeviceFound(device);
    return device;
  }

  async connect(_device, onMessage) {
    this._onMessage = onMessage;
    await delay(900);

    // Pi saluda al conectar
    setTimeout(() => this._emit('ORIENTA_READY:v1.0'), 300);

    // Heartbeat cada 3 s
    this._hbInterval = setInterval(() => {
      this._hbCount++;
      this._emit(`HB:${this._hbCount}:ts=${Date.now()}`);
    }, 3000);

    // RSSI fluctúa cada 4 s (simula movimiento)
    this._rssiInterval = setInterval(() => {
      this._rssi = -45 - Math.floor(Math.random() * 30);
    }, 4000);

    return true;
  }

  async send(message) {
    const t0 = Date.now();
    await delay(40 + Math.random() * 60);
    const latency = Date.now() - t0;
    // Pi hace eco del mensaje
    setTimeout(() => this._emit(`ECHO:${message}`), 80);
    return latency;
  }

  async measureRSSI() {
    // Pequeña fluctuación aleatoria
    this._rssi = Math.max(-90, Math.min(-35, this._rssi + (Math.random() > 0.5 ? 2 : -2)));
    return this._rssi;
  }

  async disconnect() {
    clearInterval(this._hbInterval);
    clearInterval(this._rssiInterval);
    this._onMessage = null;
  }

  _emit(text) {
    this._onMessage?.({ text, direction: 'rx' });
  }
}

// ── REAL — react-native-ble-plx con protocolo NUS ────────────────────────────
class BLETestServiceReal {
  constructor() {
    // require lazy: solo se carga si se instancia (dev build, no Expo Go)
    const { BleManager } = require('react-native-ble-plx');
    this._manager      = new BleManager();
    this._device       = null;
    this._subscription = null;
  }

  scan(onDeviceFound) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this._manager.stopDeviceScan();
        reject(new Error('Tiempo agotado. Verifica que el Raspberry Pi está encendido y transmitiendo.'));
      }, SCAN_TIMEOUT_MS);

      this._manager.startDeviceScan(null, { allowDuplicates: false }, (error, device) => {
        if (error) { clearTimeout(timeout); reject(error); return; }
        if (device?.name?.includes('ORIENTA')) {
          clearTimeout(timeout);
          this._manager.stopDeviceScan();
          onDeviceFound(device);
          resolve(device);
        }
      });
    });
  }

  async connect(device, onMessage) {
    this._device = await device.connect();
    await this._device.discoverAllServicesAndCharacteristics();

    // Suscribirse a notificaciones TX del Pi
    this._subscription = this._device.monitorCharacteristicForService(
      NUS_SERVICE_UUID,
      NUS_TX_UUID,
      (error, characteristic) => {
        if (error || !characteristic?.value) return;
        const text = atob(characteristic.value);
        onMessage({ text, direction: 'rx' });
      }
    );
    return true;
  }

  async send(message) {
    if (!this._device) throw new Error('Sin conexión BLE activa');
    const t0 = Date.now();
    await this._device.writeCharacteristicWithResponseForService(
      NUS_SERVICE_UUID,
      NUS_RX_UUID,
      btoa(message)
    );
    return Date.now() - t0;
  }

  async measureRSSI() {
    if (!this._device) return null;
    const d = await this._device.readRSSI();
    return d.rssi;
  }

  async disconnect() {
    this._subscription?.remove();
    await this._device?.cancelConnection();
    this._device = null;
  }
}

export const BLETestService = (!__DEV__ || FORCE_REAL_BLE)
  ? new BLETestServiceReal()
  : new BLETestServiceMock();
export default BLETestService;
