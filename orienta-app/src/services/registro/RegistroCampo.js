// ── RegistroCampo: grabación de las pruebas de campo ─────────────────────────
//
// Mientras FEATURES.registroCampo esté activo, la app guarda en el teléfono un
// archivo por cada vez que se abre (formato JSON Lines: una línea = un evento).
// Sirve para analizar después, con datos, por qué un aviso llegó tarde, por qué
// eligió otra estación, cuánto se desvió la guía interior, etc.
//
// Qué se graba (campo "tipo" de cada línea):
//   sesion             cabecera: versión, dispositivo, GPS real o simulado, AURA nativo o mock
//   gps                cada lectura: lat, lng, precisión, velocidad, rumbo, altitud
//   estacion_cercana   la estación elegida en Inicio y a qué distancia
//   nav_inicio/nav_fin ruta elegida, paradas con coordenadas, transbordo
//   nav_parada         cambio de "próxima parada" (con la distancia real a ella)
//   nav_estado         en ruta → aproximándote → llegaste (con distancia al destino)
//   voz                todo lo que la app dice en voz alta
//   aura_estado        posición interior 1 vez por segundo (x, y, piso, pasos, rumbo…)
//   aura_evento        avisos del algoritmo interior (giros, desvíos, llegada…)
//   aura_guia          pedido de "Guíame al andén" y su respuesta
//   marca              botones de prueba: "Bus en parada" / "Algo falló"
//   error              errores y advertencias de la app
//
// Los archivos quedan en la memoria interna de la app (no los ve el usuario).
// Para sacarlos: Inicio → "Registros de prueba" → "Guardar en el teléfono".

import { Platform, AppState } from 'react-native';
import { FEATURES, APP_CONFIG } from '../../config/appConfig';

// expo-file-system existe en la app compilada; en tests/web puede no estar.
let FS = null;
try {
  // eslint-disable-next-line global-require
  FS = require('expo-file-system');
} catch {
  FS = null;
}

const CARPETA = 'registros';
const MAX_ARCHIVOS = 40;          // se borran los más viejos
const FLUSH_MS = 4000;            // cada cuánto se escribe al archivo
const FLUSH_LINEAS = 30;          // o antes (en segundo plano el temporizador puede no correr)
const AURA_ESTADO_MS = 1000;      // muestreo del estado interior

const ACTIVO = FEATURES.registroCampo !== false;

const dos = (n) => String(n).padStart(2, '0');
const sello = (d = new Date()) =>
  `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}_${dos(d.getHours())}-${dos(d.getMinutes())}-${dos(d.getSeconds())}`;

const redondear = (v, dec) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10 ** dec) / 10 ** dec : v ?? null;

let archivo = null;          // File de la sesión actual
let nombreSesion = null;
let buffer = [];
let timer = null;
let ultimoGpsClave = null;
let ultimoAuraEstado = 0;
let fallos = 0;
let memoria = [];            // respaldo si no hay sistema de archivos (tests / web)
const oyentes = new Set();

const carpeta = () => {
  if (!FS) return null;
  const dir = new FS.Directory(FS.Paths.document, CARPETA);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
};

const escribir = () => {
  if (!buffer.length) return;
  const lineas = buffer;
  buffer = [];
  if (!archivo) {
    memoria = memoria.concat(lineas).slice(-2000);
    return;
  }
  try {
    archivo.write(lineas.join('\n') + '\n', { append: true });
    fallos = 0;
  } catch (e) {
    fallos += 1;
    // Reintentar en el próximo ciclo; tras varios fallos, seguir solo en memoria.
    if (fallos < 5) buffer = lineas.concat(buffer);
    else {
      memoria = memoria.concat(lineas).slice(-2000);
      archivo = null;
    }
  }
};

const programar = () => {
  if (timer) return;
  timer = setInterval(escribir, FLUSH_MS);
};

const limpiarViejos = () => {
  try {
    const dir = carpeta();
    if (!dir) return;
    const archivos = dir
      .list()
      .filter((f) => f instanceof FS.File && f.name.endsWith('.jsonl'))
      .sort((a, b) => a.name.localeCompare(b.name));
    archivos.slice(0, Math.max(0, archivos.length - MAX_ARCHIVOS)).forEach((f) => {
      try { f.delete(); } catch { /* nada */ }
    });
  } catch { /* nada */ }
};

const abrir = () => {
  if (nombreSesion) return;
  nombreSesion = `orienta_${sello()}.jsonl`;
  try {
    const dir = carpeta();
    if (dir) {
      limpiarViejos();
      archivo = new FS.File(dir, nombreSesion);
      archivo.create({ overwrite: true });
    }
  } catch {
    archivo = null;
  }
  programar();
};

// Pantalla apagada / app al fondo: queda anotado (para verificar que el GPS
// siguió llegando) y se escribe enseguida, porque en segundo plano los
// temporizadores de JS pueden no correr.
let appStateSub = null;
const vigilarAppState = () => {
  if (appStateSub || !AppState?.addEventListener) return;
  appStateSub = AppState.addEventListener('change', (estado) => {
    anotar('app_estado', { estado });
    escribir();
  });
};

const anotar = (tipo, datos = {}) => {
  if (!ACTIVO) return;
  try {
    abrir();
    vigilarAppState();
    const linea = JSON.stringify({ t: Date.now(), tipo, ...datos });
    buffer.push(linea);
    oyentes.forEach((cb) => { try { cb(tipo, datos); } catch { /* nada */ } });
    if (buffer.length >= FLUSH_LINEAS) escribir();
  } catch { /* el registro nunca debe romper la app */ }
};

export const RegistroCampo = {
  activo: ACTIVO,

  /** Llamar una vez al arrancar la app. */
  iniciar({ gpsSimulado, auraNativo } = {}) {
    if (!ACTIVO) return;
    anotar('sesion', {
      version: 1,
      app: APP_CONFIG.version,
      plataforma: Platform.OS,
      android: Platform.Version,
      gpsSimulado: !!gpsSimulado,
      auraNativo: auraNativo ?? null,
      inicio: new Date().toISOString(),
    });
  },

  /** Cualquier evento libre. */
  anotar,

  /** Lectura de GPS (se ignoran duplicados de la misma lectura). */
  gps(loc, { simulado = false } = {}) {
    if (!ACTIVO || !loc) return;
    const clave = `${loc.timestamp ?? ''}|${loc.latitude}|${loc.longitude}`;
    if (clave === ultimoGpsClave) return;
    ultimoGpsClave = clave;
    anotar('gps', {
      lat: redondear(loc.latitude, 7),
      lng: redondear(loc.longitude, 7),
      prec: redondear(loc.accuracy, 1),
      vel: redondear(loc.speed, 2),          // m/s
      rumbo: redondear(loc.heading, 1),
      alt: redondear(loc.altitude, 1),
      tsGps: loc.timestamp ?? null,
      ...(simulado ? { simulado: true } : {}),
    });
  },

  /** Estado interior de AURA, muestreado a 1 por segundo y resumido. */
  auraEstado(e) {
    if (!ACTIVO || !e) return;
    const ahora = Date.now();
    if (ahora - ultimoAuraEstado < AURA_ESTADO_MS) return;
    const i = e.interior;
    // Sin sensores ni guía no hay nada interesante que guardar.
    if (!e.sensoresActivos && !i?.navegando) return;
    ultimoAuraEstado = ahora;
    const n = i?.inercial ?? {};
    anotar('aura_estado', {
      modo: e.modo,
      x: redondear(n.x, 2),
      y: redondear(n.y, 2),
      z: redondear(n.z, 2),
      nivel: n.nivel ?? null,
      rumbo: redondear(n.rumbo, 1),
      rumboCompas: redondear(n.rumboCompas, 1),
      pasos: n.pasos ?? null,
      zancada: redondear(n.longitudUltimoPaso, 2),
      factorZancada: redondear(n.factorZancada, 3),
      magPerturbado: n.campoPerturbado ?? null,
      altRel: redondear(n.altitudRelativa, 2),
      barometro: n.tieneBarometro ?? null,
      fijada: n.posicionFijada ?? null,
      navegando: !!i?.navegando,
      progresoM: redondear(i?.progresoM, 1),
      restanteM: redondear(i?.restanteM, 1),
      aSiguienteM: redondear(i?.distanciaASiguienteM, 1),
      errorLateralM: redondear(i?.errorLateralM, 2),
      desviado: i?.desviado ?? null,
      indicacion: i?.siguienteIndicacion?.orden ?? null,
      cercano: i?.puntoCercano ? `${i.puntoCercano.nombre} (${redondear(i.puntoCercano.distanciaM, 1)} m)` : null,
      llegada: i?.llegada ?? null,
      ext: e.exterior?.activo
        ? { fase: e.exterior.fase, distM: redondear(e.exterior.distanciaM, 0), prec: redondear(e.exterior.precisionM, 0) }
        : undefined,
    });
  },

  /** Evento del algoritmo AURA. La ruta completa solo se guarda al iniciarla. */
  auraEvento(ev) {
    if (!ACTIVO || !ev) return;
    const { ruta, ...resto } = ev;
    const conRuta = ev.evento === 'ruta_iniciada' || ev.evento === 'ruta_recalculada';
    anotar('aura_evento', conRuta && ruta
      ? {
          ...resto,
          ruta: {
            origen: ruta.origen?.id,
            destino: ruta.destino?.id,
            distanciaTotalM: redondear(ruta.distanciaTotalM, 1),
            puntos: (ruta.puntos ?? []).map((p) => [p.id, p.nombre, redondear(p.x, 2), redondear(p.y, 2), redondear(p.z, 2), p.nivel]),
            indicaciones: (ruta.indicaciones ?? []).map((x) => [x.orden, x.tipo, redondear(x.enM, 1), x.texto]),
          },
        }
      : resto);
  },

  /** Marca manual durante la prueba. */
  marca(etiqueta, datos = {}) {
    anotar('marca', { etiqueta, ...datos });
    escribir(); // que quede guardada aunque cierren la app enseguida
  },

  error(origen, err) {
    anotar('error', { origen, mensaje: String(err?.message ?? err).slice(0, 500) });
  },

  /** Fuerza la escritura (al salir de una pantalla, antes de exportar). */
  guardarAhora() {
    escribir();
  },

  sesionActual() {
    return nombreSesion;
  },

  /** Avisa cada anotación (para contadores en pantalla). Devuelve desuscribir. */
  suscribir(cb) {
    oyentes.add(cb);
    return () => oyentes.delete(cb);
  },

  // ── Gestión de archivos (pantalla Registros de prueba) ──────────────────

  /** [{ nombre, bytes, fecha, actual }], más reciente primero. */
  listar() {
    escribir();
    try {
      const dir = carpeta();
      if (!dir) return [];
      return dir
        .list()
        .filter((f) => f instanceof FS.File && f.name.endsWith('.jsonl'))
        .map((f) => ({
          nombre: f.name,
          bytes: f.size ?? 0,
          fecha: f.lastModified ?? null,
          actual: f.name === nombreSesion,
          uri: f.uri,
        }))
        .sort((a, b) => b.nombre.localeCompare(a.nombre));
    } catch {
      return [];
    }
  },

  /** Contenido de un registro (texto). */
  async leer(nombre) {
    escribir();
    const dir = carpeta();
    if (!dir) return memoria.join('\n');
    return new FS.File(dir, nombre).text();
  },

  /**
   * Copia registros a una carpeta que elige el usuario (p. ej. Descargas).
   * Android muestra el selector de carpeta (elige Descargas o crea "ORIENTA").
   * @returns número de archivos copiados
   */
  async exportar(nombres) {
    if (!FS) throw new Error('No disponible en este entorno');
    escribir();
    const destino = await FS.Directory.pickDirectoryAsync();
    if (!destino) return 0;
    const dir = carpeta();
    let n = 0;
    for (const nombre of nombres) {
      const texto = await new FS.File(dir, nombre).text();
      // .txt: se abre en cualquier celular y se puede mandar por WhatsApp o Drive.
      const f = destino.createFile(nombre.replace(/\.jsonl$/, '.txt'), 'text/plain');
      f.write(texto);
      n += 1;
    }
    return n;
  },

  borrar(nombre) {
    if (nombre === nombreSesion) return false;
    try {
      new FS.File(carpeta(), nombre).delete();
      return true;
    } catch {
      return false;
    }
  },

  /** Solo tests: detiene el temporizador de escritura. */
  _detener() {
    escribir();
    if (timer) clearInterval(timer);
    timer = null;
    appStateSub?.remove?.();
    appStateSub = null;
  },

};

export default RegistroCampo;
