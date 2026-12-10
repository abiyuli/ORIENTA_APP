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

// ── Edición de la app ────────────────────────────────────────────────────────
// Del mismo código salen dos apps, que se pueden instalar juntas:
//   • "ORIENTA" (final, para las personas usuarias): sin nada de calibración.
//   • "ORIENTA Calibración": con registros de prueba, botones Parada/Falla,
//     pantalla Prueba interior y el mapa de la casa de prueba.
// La elige compilar-y-probar.bat con EXPO_PUBLIC_EDICION=final|calibracion
// (Expo la fija al empaquetar el JavaScript). Por defecto: calibración.
export const EDICION = process.env.EXPO_PUBLIC_EDICION === 'final' ? 'final' : 'calibracion';
const CALIBRACION = EDICION === 'calibracion';

// ── Funcionalidades ──────────────────────────────────────────────────────────
// dispositivoPi: cámara del pecho (Raspberry Pi 5 "ORIENTA-PI", YOLO + OCR).
// Durante la navegación la app se conecta sola (VisionService, con el mismo
// BLETestService de la prueba Bluetooth), dice obstáculos, podotáctil y
// letreros, y confirma el andén con el letrero (PoliticaVision). Si el Pi no
// está, reintenta en silencio cada 15 s y la guía funciona igual.
export const FEATURES = {
  dispositivoPi: true,
  // Cámara en reposo dentro del bus. false (pruebas de nov/2026): la cámara SIGUE
  // activa en el bus, como al caminar (obstáculos y letreros), y el botón 👁 se
  // muestra. Volver a true después de las pruebas para ahorrar batería del Pi.
  reposoEnBus: false,
  // Pantalla "Prueba Bluetooth (Raspberry)": conecta el celular con el Pi
  // (rpi/orienta_pi.py) y prueba mensajes, eco y señal. Solo en calibración.
  pruebaBLE: CALIBRACION,
  // Cámara simulada: durante el viaje, botones «🎥 Simular cámara» y «👁 Simular» para
  // probar la geolocalización interior y exterior y todo lo que depende de la cámara
  // (corrección por letrero, confirmación del andén, obstáculos) SIN el Raspberry.
  // Los mensajes tienen el formato del Pi (CamaraSimulada.js). Solo en calibración.
  camaraSimulada: CALIBRACION,
  // Flecha de guía: durante la guía interior, botón «🧭 Flecha» que muestra hacia dónde
  // girar respecto de hacia dónde caminas (FlechaGuia.js). Solo en calibración.
  flechaGuia: CALIBRACION,
  // Aviso periódico en la guía interior: cada N metros caminados dice dónde estás,
  // recalcula la ruta desde ahí y dice hacia dónde seguir (AvisoPeriodico.js).
  // En las dos ediciones. null = apagado.
  avisoPeriodicoM: 15,
  // GPS simulado (recorre la Línea A cada 5 s).
  //   null  = automático: simulado solo en Expo Go / web; REAL en la app compilada.
  //   true  = forzar simulado (probar rutas sin moverse)
  //   false = forzar real
  gpsSimulado: null,
  // Registro de pruebas de campo: guarda GPS, avisos, voz y la guía interior en
  // un archivo por sesión, y muestra los botones "Bus en parada" / "Algo falló"
  // y la pantalla "Registros de prueba". Poner en false para la versión que
  // usarán las personas usuarias finales.
  registroCampo: CALIBRACION,
  // Mapa de prueba "Casa (prueba de pisos)" (data/aura/mapa_casa_prueba.json):
  // piso 1 y piso 2 unidos por una escalera, para probar el cambio de piso
  // sin ir a la estación. Poner en false para la versión final.
  mapaCasaPrueba: CALIBRACION,
  // Mapa grabado con el celular ("Grabar mapa nuevo" / "Usar este mapa en la app").
  // Solo en calibración: en la app final se usan únicamente los mapas revisados
  // que vienen con la app (aura_mapas.json), aunque haya una grabación guardada.
  mapaGrabado: CALIBRACION,
  // Mapa de calles (Leaflet + OpenStreetMap en un WebView) durante el viaje.
  // false = en su lugar se muestra el progreso de la ruta en letras grandes
  // (no necesita internet). El mapa se veía en negro en el celular de prueba.
  mapaCalles: false,
  // Historial de viajes (pantalla y guardado de los viajes). Solo en calibración:
  // la app final no lo tiene (pedido del 10/12/2026: innecesario y guarda datos).
  historial: CALIBRACION,
  // Historial: si no hay viajes reales, muestra 2 viajes SIMULADOS (marcados
  // así) para revisar la interfaz. Solo en calibración.
  historialDemo: CALIBRACION,
};
