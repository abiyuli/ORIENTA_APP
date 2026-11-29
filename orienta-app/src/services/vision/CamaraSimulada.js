/**
 * Cámara simulada: mensajes con el MISMO formato que manda el Raspberry (contrato BLE v2.2,
 * vision-ocr/CONTRATO_BLE.md), para probar la geolocalización interior y exterior y todo lo
 * que depende de la cámara SIN el Pi: corrección por letrero (FusionLetrero), confirmación
 * del andén (PoliticaVision), obstáculos, podotáctil y el registro de campo.
 *
 * Solo arma mensajes; quien los entrega es VisionService.simular() (edición Calibración).
 *
 * El `tam` del letrero se calcula al revés del modelo de distanciaLetrero.js: si se elige
 * "letrero a 4 m", la app vuelve a estimar 4 m con distanciaPorTam(tam). Así se prueba la
 * cadena completa con distancias conocidas, como si la cámara del pecho (quieta, mirando al
 * frente) viera el letrero a esa distancia.
 *
 * Lógica pura: se prueba sin teléfono.
 */
import { ANCHO_LETRERO_M, FOV_HORIZONTAL_GRADOS, DISTANCIA_MIN_M, DISTANCIA_MAX_M } from './distanciaLetrero';
import { idEmbarque } from './PoliticaVision';

/** Distancias que ofrece el panel de prueba (m). */
export const DISTANCIAS_PRUEBA_M = [2, 4, 6];

/** `tam` (ancho del letrero / ancho de la imagen) que vería la cámara a `distanciaM`. */
export const tamParaDistancia = (distanciaM, { anchoM = ANCHO_LETRERO_M, fovGrados = FOV_HORIZONTAL_GRADOS } = {}) => {
  const d = Math.min(DISTANCIA_MAX_M, Math.max(DISTANCIA_MIN_M, Number(distanciaM) || 3));
  const tam = anchoM / (d * 2 * Math.tan(((fovGrados / 2) * Math.PI) / 180));
  return Math.round(Math.min(1, tam) * 1000) / 1000;
};

/** Texto que diría el letrero: el nombre del punto sin lo que va entre paréntesis ni la puerta. */
export const textoLetrero = (nombre = '') => String(nombre).split('(')[0].split(',')[0].trim();

/** Rutas escritas en el nombre: «Embarque Norte 2 (B, D, 11)» → "B D 11". null si no hay. */
export const rutasDelNombre = (nombre = '') => {
  const m = /\(([^)]*)\)/.exec(String(nombre));
  if (!m) return null;
  const rutas = m[1].replace(/l[ií]nea/gi, ' ').split(/[\s,]+/).filter(Boolean).join(' ');
  return rutas || null;
};

/** ¿El punto leído es del embarque al que vamos? (mismo id, o mismo sentido y número). */
export const coincideConObjetivo = (punto, objetivo) => {
  if (!punto || !objetivo) return false;
  if (punto.id && objetivo.id && punto.id === objetivo.id) return true;
  const a = idEmbarque(punto.nombre ?? '');
  const b = idEmbarque(objetivo.nombre ?? '');
  return !!(a.sentido && a.num && a.sentido === b.sentido && a.num === b.num);
};

/**
 * Mensaje `letrero` como el del Pi.
 * @param {object} p
 * @param {{id:string,nombre:string}} p.punto        punto del mapa que "se lee"
 * @param {number} [p.distanciaM=4]                   a qué distancia está el letrero
 * @param {{id,nombre}|null} [p.objetivo]             embarque de destino (para `coincide`)
 * @param {'izq'|'frente'|'der'} [p.dir='frente']     tercio de la imagen
 */
export const letreroSimulado = ({ punto, distanciaM = 4, objetivo = null, dir = 'frente' }) => {
  if (!punto?.id) return null;
  const m = {
    t: 'letrero',
    texto: textoLetrero(punto.nombre ?? punto.id),
    confiable: true,
    dir,
    punto: punto.id,
    nombre: punto.nombre ?? punto.id,
    tam: tamParaDistancia(distanciaM),
    simulado: true,
  };
  const rutas = rutasDelNombre(punto.nombre);
  if (rutas) m.rutas = rutas;
  if (objetivo) m.coincide = coincideConObjetivo(punto, objetivo);
  return m;
};

/** "No veo ningún letrero" (respuesta a LEER sin lectura). */
export const sinLetreroSimulado = () => ({ t: 'letrero', texto: '', simulado: true });

export const obstaculoSimulado = (causa = 'persona') => ({ t: 'camino', estado: 'obstruido', causas: [causa], simulado: true });
export const caminoLibreSimulado = () => ({ t: 'camino', estado: 'libre', simulado: true });
export const podotactilSimulado = (estado = 'libre') => ({ t: 'podotactil', estado, dir: 'frente', simulado: true });
export const personalSimulado = (dir = 'frente') => ({ t: 'personal', dir, simulado: true });

const dist = (a, b) => (a && b && Number.isFinite(a.x) && Number.isFinite(b.x) ? Math.hypot(a.x - b.x, a.y - b.y) : Infinity);

/**
 * Puntos que tiene sentido "leer" (embarques, salidas, entradas; no los nodos internos del
 * pasillo), los más cercanos a la posición por pasos primero.
 * @returns {Array<{id,nombre,tipo,x,y,d}>}
 */
export const candidatosLetrero = (puntos, posicion = null, max = 4) => {
  const conPos = posicion?.posicionFijada !== false && Number.isFinite(posicion?.x);
  return (Array.isArray(puntos) ? puntos : [])
    .filter((p) => p?.id && !p.interno && (p.tipo === 'destino' || p.tipo === 'entrada' || p.tipo === 'origen' || /salida|embarque/i.test(p.nombre ?? '')))
    .map((p) => ({ ...p, d: conPos ? dist(p, posicion) : Infinity }))
    .sort((a, b) => a.d - b.d || String(a.nombre).localeCompare(String(b.nombre), 'es'))
    .slice(0, max);
};
