/**
 * Dónde se guarda el mapa grabado en el celular.
 *
 * - "En curso": la grabación que se está haciendo (se guarda en cada punto,
 *   por si la app se cierra en medio de la estación).
 * - "Para la app": la zona que el usuario decidió usar. useAura la combina con
 *   el mapa que viene en la app al iniciar, así no hace falta recompilar.
 * - Exportar: escribe el aura_mapas.json completo en una carpeta que se elige
 *   (Descargas, Drive…) para pasarlo al repositorio.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

let FS = null;
try {
  // eslint-disable-next-line global-require
  FS = require('expo-file-system');
} catch {
  FS = null;
}

const CLAVE_EN_CURSO = 'aura:grabacionEnCurso:v1';
const CLAVE_PARA_APP = 'aura:mapaGrabado:v1';

const leer = async (clave) => {
  try {
    const t = await AsyncStorage.getItem(clave);
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
};

export const MapaGrabado = {
  /** @returns {Promise<{centroId:string, grabacion:object}|null>} */
  cargarEnCurso: () => leer(CLAVE_EN_CURSO),
  guardarEnCurso: (centroId, grabacion) =>
    AsyncStorage.setItem(CLAVE_EN_CURSO, JSON.stringify({ centroId, grabacion })).catch(() => {}),
  borrarEnCurso: () => AsyncStorage.removeItem(CLAVE_EN_CURSO).catch(() => {}),

  /** @returns {Promise<{centroId:string, zona:object, guardado:string}|null>} */
  cargarParaApp: () => leer(CLAVE_PARA_APP),
  guardarParaApp: (centroId, zona) =>
    AsyncStorage.setItem(CLAVE_PARA_APP, JSON.stringify({ centroId, zona, guardado: new Date().toISOString() })),
  borrarParaApp: () => AsyncStorage.removeItem(CLAVE_PARA_APP),

  /**
   * Escribe el mapa en una carpeta elegida por el usuario.
   * @returns {Promise<string|null>} nombre del archivo, o null si canceló
   */
  async exportar(mapa, nombreBase = 'aura_mapas') {
    if (!FS?.Directory?.pickDirectoryAsync) throw new Error('No disponible en este entorno');
    const destino = await FS.Directory.pickDirectoryAsync();
    if (!destino) return null;
    const d = new Date();
    const dos = (n) => String(n).padStart(2, '0');
    const nombre = `${nombreBase}_${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}_${dos(d.getHours())}-${dos(d.getMinutes())}.json`;
    const f = destino.createFile(nombre, 'application/json');
    f.write(JSON.stringify(mapa, null, 2));
    return nombre;
  },
};

export default MapaGrabado;
