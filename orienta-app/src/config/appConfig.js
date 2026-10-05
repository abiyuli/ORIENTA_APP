export const APP_CONFIG = {
  name: 'ORIENTA',
  version: '1.0.0',
  gps: {
    timeoutMs: 10000,
    maxAgeMs: 30000,
  },
  haptics: {
    loadMs: 100,
    confirmMs: 200,
  },
  cache: {
    locationMaxAgeMs: 5 * 60 * 1000,
  },
  network: {
    pollIntervalMs: 10000,
  },
};

// ── Funcionalidades en pausa ─────────────────────────────────────────────────
// dispositivoPi: conexión BLE con el dispositivo externo (Raspberry Pi 5) que
// enviará datos de imágenes. El código queda intacto (BLETestScreen,
// BLETestService, BluetoothService, rpi/orienta_pi.py); solo se oculta de la
// app. Cambiar a true cuando el dispositivo esté listo.
export const FEATURES = {
  dispositivoPi: false,
  // GPS simulado (recorre la Línea A cada 5 s).
  //   null  = automático: simulado solo en Expo Go / web; REAL en la app compilada.
  //   true  = forzar simulado (probar rutas sin moverse)
  //   false = forzar real
  gpsSimulado: null,
  // Registro de pruebas de campo: guarda GPS, avisos, voz y la guía interior en
  // un archivo por sesión, y muestra los botones "Bus en parada" / "Algo falló"
  // y la pantalla "Registros de prueba". Poner en false para la versión que
  // usarán las personas usuarias finales.
  registroCampo: true,
};
