/**
 * Registro de SENSORES de la guía interior (solo app de calibración, FEATURES.registroCampo).
 *
 * Distinto de RegistroCampo (.jsonl con GPS, voz y estado cada 1 s): aquí la librería
 * escribe desde Kotlin las muestras crudas a 50 Hz (acelerómetro, giroscopio, brújula,
 * barómetro, pasos), los eventos y las acciones, en
 * <archivos de la app>/registros_sensores/registro_<fecha>_<zona>.ndjson.
 * Con ese archivo, en la PC se reproduce el recorrido con otra versión del algoritmo
 * (ReproductorRegistroTest) sin volver a la estación.
 *
 * Empieza solo al pulsar «Guíame al andén» y termina al llegar o al cancelar.
 * «Marcar puerta» guarda dónde estaba REALMENTE la persona (lo elige quien acompaña).
 */
import { Platform } from 'react-native';
import AuraNativo from '../../../modules/aura-nativo';
import { FEATURES } from '../../config/appConfig';
import RegistroCampo from './RegistroCampo';
import { crearRegistroCampo, puntosParaMarcar, resumirRegistro, resultadoDesdeColaVoz } from './registroSensoresFormato';

let FS = null;
try {
  // eslint-disable-next-line global-require
  FS = require('expo-file-system');
} catch {
  FS = null;
}

const CARPETA = 'registros_sensores'; // la misma que CARPETA_REGISTROS en AuraNativoModule.kt
const VOZ = new Set(['voz', 'voz_caducada', 'voz_cortada', 'voz_repetida']);

const DISPONIBLE = FEATURES.registroCampo === true && typeof AuraNativo?.iniciarRegistro === 'function';
const ctrl = DISPONIBLE ? crearRegistroCampo(AuraNativo) : null;
const oyentes = new Set();
const avisar = () => oyentes.forEach((f) => { try { f(); } catch { /* nada */ } });

const carpeta = () => {
  if (!FS) return null;
  const dir = new FS.Directory(FS.Paths.document, CARPETA);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
};

const celular = () => {
  const c = Platform.constants ?? {};
  return [c.Manufacturer, c.Model].filter(Boolean).join(' ') || `${Platform.OS} ${Platform.Version}`;
};

export const RegistroSensores = {
  disponible: DISPONIBLE,

  get grabando() { return !!ctrl?.estado().activo; },
  get marcas() { return ctrl?.estado().marcas ?? 0; },

  suscribir(f) { oyentes.add(f); return () => oyentes.delete(f); },

  /** Al empezar la guía. Nunca lanza: si falla, la guía sigue igual. */
  async iniciar({ centroId = null, zonaId = null, destinoId = null } = {}) {
    if (!ctrl || ctrl.estado().activo) return null;
    try {
      const ruta = await ctrl.iniciar({ celular: celular(), centroId, zonaId, destinoId });
      RegistroCampo.anotar('sensores_inicio', { ruta, zonaId, destinoId });
      avisar();
      return ruta;
    } catch (e) {
      RegistroCampo.anotar('error', { donde: 'RegistroSensores.iniciar', msj: String(e?.message ?? e) });
      return null;
    }
  },

  async detener(motivo = '') {
    if (!ctrl?.estado().activo) return null;
    try {
      const r = await ctrl.detener();
      RegistroCampo.anotar('sensores_fin', { motivo, ...(r ?? {}) });
      avisar();
      return r;
    } catch (e) {
      RegistroCampo.anotar('error', { donde: 'RegistroSensores.detener', msj: String(e?.message ?? e) });
      return null;
    }
  },

  /** «Marcar puerta»: el punto donde la persona está de verdad. */
  async marcarPuerta(puntoId, nota = '') {
    if (!ctrl) return false;
    const ok = await ctrl.marcarPuerta(puntoId, nota).catch(() => false);
    if (ok) { RegistroCampo.anotar('sensores_marca', { puntoId, nota }); avisar(); }
    return ok;
  },

  /** Desde el director de voz: qué pasó con cada frase (dicha, caducada, cortada, repetida). */
  voz(tipo, datos = {}) {
    if (!ctrl?.estado().activo || !VOZ.has(tipo) || !datos?.texto) return;
    ctrl.registrarVoz(datos.p ?? 2, datos.texto, resultadoDesdeColaVoz(tipo)).catch(() => {});
  },

  puntosParaMarcar,

  /** Archivos .ndjson guardados (el más nuevo primero). */
  listar() {
    try {
      const dir = carpeta();
      if (!dir) return [];
      return dir.list()
        .filter((f) => f instanceof FS.File && f.name.endsWith('.ndjson'))
        .map((f) => ({ nombre: f.name, bytes: f.size ?? 0 }))
        .sort((a, b) => (a.nombre < b.nombre ? 1 : -1));
    } catch {
      return [];
    }
  },

  async resumen(nombre) {
    const texto = await new FS.File(carpeta(), nombre).text();
    const r = resumirRegistro(texto);
    const ev = Object.entries(r.eventos).map(([k, v]) => `${k} ${v}`).join(', ') || 'ninguno';
    return [
      `Duración: ${Math.round(r.duracionS)} s`,
      `Muestras de sensores: ${r.porTipo.muestra ?? 0}`,
      `Pasos del sensor: ${r.porTipo.paso_hw ?? 0}`,
      `Puertas marcadas: ${r.marcas.length}`,
      `Eventos: ${ev}`,
      `Voz: ${r.voz.dicha} dichas, ${r.voz.cortada} cortadas, ${r.voz.caducada} caducadas`,
      r.errores.length ? `Líneas con error: ${r.errores.length}` : 'Sin líneas con error',
    ].join('\n');
  },

  /** Copia a una carpeta que elige la persona (selector de Android). @returns número copiado */
  async exportar(nombres) {
    if (!FS?.Directory?.pickDirectoryAsync) throw new Error('No disponible en este entorno');
    const destino = await FS.Directory.pickDirectoryAsync();
    if (!destino) return 0;
    const dir = carpeta();
    let n = 0;
    for (const nombre of nombres) {
      const texto = await new FS.File(dir, nombre).text();
      destino.createFile(nombre, 'application/x-ndjson').write(texto);
      n += 1;
    }
    return n;
  },

  borrar(nombre) {
    if (this.grabando) return false;
    try {
      new FS.File(carpeta(), nombre).delete();
      return true;
    } catch {
      return false;
    }
  },
};

export default RegistroSensores;
