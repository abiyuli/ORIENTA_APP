/**
 * Aviso periódico de la guía interior (pedido del 10/12/2026): cada CADA_M metros
 * caminados, la app dice dónde está la persona, recalcula la ruta desde ahí y dice
 * hacia dónde seguir. Ejemplo:
 *   «Estás frente a Embarque Sur 1. Camina de frente por el pasillo central. Tu embarque,
 *    Embarque Norte 2, está a unos 12 metros, a tu izquierda.»
 *
 * Los metros se cuentan con los pasos (posición inercial), no con el avance sobre la ruta:
 * así cuentan aunque la persona se haya desviado. Un salto grande de posición (corrección
 * por «Estoy aquí», letrero o esquina) no se suma.
 *
 * Lógica pura: se prueba sin teléfono. El hook useAvisoPeriodico la conecta con AURA.
 */
import { nombreParaPersona, fraseEvento } from './FrasesPasillo';
import { CONFIANZA } from './estadoConCampos';

export const CADA_M = 15;
export const SALTO_MAX_M = 4;     // un movimiento mayor entre dos estados es una corrección, no pasos
export const CERCA_DESTINO_M = 10; // ya cerca: manda el aviso de llegada, no este
export const FRENTE_M = 3;         // hasta aquí se dice «frente a»

const finito = (v) => typeof v === 'number' && Number.isFinite(v);

/** Contador de metros caminados durante una guía. */
export const crearContador = (cadaM = CADA_M) => {
  let ultimo = null;   // { x, y, nivel }
  let acumulado = 0;
  let clave = null;    // zona + destino: si cambia, se empieza de cero
  return {
    /**
     * @param {object} interior  estado.interior de AURA
     * @returns {boolean} true si toca avisar (y el contador vuelve a cero)
     */
    actualizar(interior) {
      const i = interior?.inercial;
      if (!interior?.navegando || interior.llegada || !finito(i?.x) || !finito(i?.y)) {
        ultimo = null;
        return false;
      }
      const k = `${interior.zonaId ?? ''}|${interior.ruta?.destino?.id ?? ''}`;
      if (k !== clave) {
        clave = k;
        acumulado = 0;
        ultimo = null;
      }
      if (ultimo && ultimo.nivel === (i.nivel ?? 0)) {
        const d = Math.hypot(i.x - ultimo.x, i.y - ultimo.y);
        if (d <= SALTO_MAX_M) acumulado += d;
      }
      ultimo = { x: i.x, y: i.y, nivel: i.nivel ?? 0 };
      if (acumulado < cadaM) return false;
      acumulado = 0;
      return true;
    },
    get metros() { return acumulado; },
    reiniciar() { acumulado = 0; ultimo = null; clave = null; },
  };
};

/** ¿Conviene avisar ahora? (no cerca del destino ni cuando ya se avisó un desvío). */
export const conviene = (interior) =>
  !!interior?.navegando &&
  !interior.llegada &&
  interior.confianza !== CONFIANZA.DESVIADO &&
  !(finito(interior.restanteM) && interior.restanteM < CERCA_DESTINO_M);

/** «Estás frente a X.» / «Estás a unos N metros de X.» */
export const fraseDondeEstas = (interior, puntos = null) => {
  const p = interior?.puntoCercano;
  if (!p) return null;
  const nombre = nombreParaPersona(p, puntos);
  if (!nombre) return null;
  const d = finito(p.distanciaM) ? p.distanciaM : 0;
  if (d <= FRENTE_M) return /^el /.test(nombre) ? `Estás en ${nombre}.` : `Estás frente a ${nombre}.`;
  const n = Math.round(d);
  return `Estás a unos ${n} metros ${/^el /.test(nombre) ? nombre.replace(/^el /, 'del ') : `de ${nombre}`}.`;
};

/** Frase completa: dónde está + hacia dónde seguir con la ruta recalculada. */
export const fraseAviso = (interior, ruta, puntos = null) => {
  const donde = fraseDondeEstas(interior, puntos);
  const seguir = ruta ? fraseEvento({ evento: 'ruta_iniciada', ruta }) : null;
  return [donde, seguir].filter(Boolean).join(' ') || null;
};

export default { crearContador, conviene, fraseDondeEstas, fraseAviso, CADA_M };
