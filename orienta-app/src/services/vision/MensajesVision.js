/**
 * Mensajes de visión que llegan del Raspberry (YOLO + OCR) por Bluetooth.
 *
 * Contrato (lo arma vision/puente_ble.py en el Pi; mantener ambos iguales):
 *   {"t":"camino","estado":"obstruido","causas":["persona","obstaculo"]}
 *   {"t":"camino","estado":"libre"}
 *   {"t":"letrero","texto":"Estación Central","confiable":true,"dir":"izq"}
 *   {"t":"letrero","texto":""}                      ← pedido con "LEER" y no hay letrero
 *   {"t":"personal","dir":"der"}   {"t":"personal","visible":false}
 *   {"t":"podotactil","estado":"libre"|"obstruido","dir":"frente"}
 *   {"t":"modo","modo":"estacion","objetivo":"pt_…"}   ← el Pi confirmó el modo (v2.0)
 *   dir: "izq" | "frente" | "der"  (tercio de la imagen; cámara al cuello)
 *   v2.0: el letrero puede traer "punto" (id de aura_mapas.json), "nombre",
 *         "rutas" ("5 8 9") y "coincide" (true/false si se mandó OBJETIVO).
 * Órdenes app → Pi: "LEER", "PERSONAL", "ESTADO",
 *                   "MODO:<reposo|camino|estacion|anden>", "OBJETIVO:<pt_id>".
 * Contrato completo: vision-ocr/CONTRATO_BLE.md
 *
 * Lógica pura (sin React): decide qué decir, con qué prioridad y qué
 * vibración. Así se prueba sin teléfono.
 */

export const ORDENES = { LEER: 'LEER', PERSONAL: 'PERSONAL', ESTADO: 'ESTADO' };

/**
 * Modos del Pi (arquitectura B: la app decide QUÉ procesa la cámara).
 *   REPOSO    YOLO y OCR quietos (en el bus / fuera del viaje)
 *   CAMINO    solo obstáculos y podotáctil obstruida (OCR solo con LEER)
 *   ESTACION  + OCR automático de letreros, comparado con el embarque objetivo
 *   ANDEN     + podotáctil libre (= borde del andén)
 */
export const MODOS = { REPOSO: 'reposo', CAMINO: 'camino', ESTACION: 'estacion', ANDEN: 'anden' };

const MODO_POR_FASE = { caminando: MODOS.CAMINO, estacion: MODOS.ESTACION, anden: MODOS.ANDEN, bus: MODOS.REPOSO };

/** Fase del viaje (NavigationScreen) → modo del Pi. */
export const modoDeFase = (fase) => MODO_POR_FASE[fase] ?? MODOS.CAMINO;

export const ordenModo = (modo) => `MODO:${modo}`;
export const ordenObjetivo = (puntoId) => `OBJETIVO:${puntoId || 'NINGUNO'}`;

const LADO = { izq: 'a tu izquierda', der: 'a tu derecha', frente: 'al frente' };
const lado = (dir) => LADO[dir] ?? '';

/** Texto del Pi → objeto, o null si no es un mensaje de visión (p. ej. "HB:3"). */
export const parsearMensaje = (texto) => {
  if (typeof texto !== 'string' || !texto.startsWith('{')) return null;
  try {
    const m = JSON.parse(texto);
    return m && typeof m.t === 'string' ? m : null;
  } catch {
    return null;
  }
};

/**
 * Qué hacer con un mensaje.
 * @returns {{ texto: string, critico: boolean, vibracion: 'heavy'|'medium'|'light'|null } | null}
 */
export const interpretar = (m) => {
  if (!m) return null;
  switch (m.t) {
    case 'camino':
      if (m.estado === 'obstruido') {
        const causas = Array.isArray(m.causas) && m.causas.length ? `: ${m.causas.join(' y ')}` : '';
        return { texto: `Cuidado, camino obstruido al frente${causas}. Detente.`, critico: true, vibracion: 'heavy' };
      }
      if (m.estado === 'libre') return { texto: 'Camino libre.', critico: false, vibracion: 'light' };
      return null;
    case 'letrero': {
      const t = (m.texto ?? '').trim();
      if (!t) return { texto: 'No veo ningún letrero.', critico: false, vibracion: null };
      const inicio = lado(m.dir) ? `Letrero ${lado(m.dir)}` : 'Letrero';
      return m.confiable === false
        ? { texto: `${inicio}, parece decir: ${t}.`, critico: false, vibracion: 'light' }
        : { texto: `${inicio}: ${t}.`, critico: false, vibracion: 'light' };
    }
    case 'personal':
      if (m.visible === false) return { texto: 'No veo personal de la ATU cerca.', critico: false, vibracion: null };
      return { texto: `Personal de la ATU ${lado(m.dir) || 'cerca'}.`, critico: false, vibracion: 'medium' };
    case 'podotactil':
      if (m.estado === 'obstruido') {
        return { texto: `La vía podotáctil está obstruida ${lado(m.dir)}.`.replace(' .', '.'), critico: true, vibracion: 'heavy' };
      }
      if (m.estado === 'libre') {
        return { texto: `Vía podotáctil ${lado(m.dir)}.`.replace(' .', '.'), critico: false, vibracion: null };
      }
      return null;
    default:
      return null;
  }
};

/**
 * Evita repetir el mismo aviso seguido (el Pi ya filtra, esto es un respaldo).
 * Los críticos se repiten antes que los informativos.
 */
export const crearFiltroRepetidos = ({ ahora = () => Date.now(), criticoMs = 4000, normalMs = 12000 } = {}) => {
  const ultimos = new Map();
  return (aviso) => {
    if (!aviso) return false;
    const t = ahora();
    const previo = ultimos.get(aviso.texto);
    if (previo !== undefined && t - previo < (aviso.critico ? criticoMs : normalMs)) return false;
    ultimos.set(aviso.texto, t);
    return true;
  };
};
