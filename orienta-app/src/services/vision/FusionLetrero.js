/**
 * Fusión pasos + letreros (idea de aura_localizacion.py, integrada a la guía AURA).
 *
 * Dentro de la estación la posición la llevan los PASOS (AURA, con deriva). Cada letrero
 * CONFIABLE que el Raspberry reconoce como un punto del mapa es un "checkpoint": si está
 * CERCA (el letrero se ve grande) y el salto es POSIBLE, la posición se corrige en silencio
 * al nodo del pasillo frente a esa puerta. La persona no tiene que pararse ni tocar nada.
 *
 * Reglas (de aura_localizacion.py):
 *   - solo lecturas confiables con punto del mapa;
 *   - letrero cercano: tam (ancho de la caja / ancho de la imagen) >= TAM_CERCA;
 *   - salto posible: a <= D_MAX_M de donde dicen los pasos → se corrige;
 *     entre D_MAX_M y D_IMPOSIBLE_M → solo si OTRA lectura del mismo punto lo confirma;
 *     más lejos → nunca (lectura equivocada);
 *   - no se corrige dos veces seguidas al mismo punto;
 *   - (nov/2026) segunda opinión del GPS (ComparadorGps), si es bueno: si dice que el punto
 *     del letrero está lejos de donde estás → no se corrige; si está de acuerdo, un salto
 *     grande se acepta sin esperar otra lectura. Si el GPS no sabe (bajo techo), como antes.
 * La puerta: el letrero dice lo mismo en todas las puertas de un embarque, así que se toma
 * la puerta de ESE embarque más cercana a la posición actual.
 *
 * Lógica pura: se prueba sin teléfono.
 */
import { idEmbarque } from './PoliticaVision';

export const FUSION = {
  TAM_CERCA: 0.18,        // el letrero ocupa >= 18 % del ancho de la imagen (está a pocos metros)
  D_MAX_M: 8,             // corrección directa
  D_IMPOSIBLE_M: 40,      // más lejos que esto, nunca
  CONFIRMAR_MS: 45000,    // ventana para que una 2.ª lectura confirme un salto grande
  REPETIR_MS: 15000,      // no volver a corregir al mismo punto antes de esto
  YA_ESTA_M: 1.0,         // ya está ahí: no hace falta corregir
  RADIO_NODO_M: 3,        // nodo del pasillo frente a la puerta: el más cercano a menos de esto
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const masCercano = (lista, a, max = Infinity) => {
  let mejor = null;
  let dMejor = max;
  for (const p of lista) {
    const d = dist(p, a);
    if (d <= dMejor) { mejor = p; dMejor = d; }
  }
  return mejor;
};
const mismoEmbarque = (a, b) => a.sentido && a.num && a.sentido === b.sentido && a.num === b.num;

/**
 * A qué punto de ESTA zona corresponde el letrero.
 * @returns {{ puerta, destino } | null}  destino = nodo del pasillo frente a la puerta (o la puerta)
 */
export const puntoDelLetrero = (m, puntos, pos) => {
  if (!m?.punto || !Array.isArray(puntos)) return null;
  const leido = idEmbarque(m.nombre ?? m.texto ?? '');
  let puerta = null;
  if (leido.sentido && leido.num) {
    const puertas = puntos.filter((p) => p.tipo === 'destino' && mismoEmbarque(idEmbarque(p.nombre), leido));
    puerta = masCercano(puertas, pos);
  } else {
    puerta = puntos.find((p) => p.id === m.punto) ?? null;
  }
  if (!puerta) return null;
  const pasillo = puntos.filter((p) => p.tipo === 'referencia');
  const nodo = masCercano(pasillo, puerta, FUSION.RADIO_NODO_M);
  return { puerta, destino: nodo ?? puerta };
};

export const crearFusionLetrero = ({ ahora = () => Date.now(), config = FUSION } = {}) => {
  let ultima = null;     // { destinoId, t }
  let pendiente = null;  // { destinoId, t }

  return {
    /**
     * @param {object} m  mensaje {t:'letrero', texto, confiable, punto, nombre, tam}
     * @param {object} ctx
     * @param {'caminando'|'estacion'|'anden'|'bus'} ctx.fase
     * @param {Array<{id,nombre,tipo,x,y}>} ctx.puntos  puntos de la zona de la guía
     * @param {{x:number,y:number,posicionFijada:boolean}|null} ctx.posicion  posición por pasos
     * @param {(punto:{x,y})=>'si'|'no'|'no_sabe'} [ctx.gps]  opinión del GPS (ComparadorGps.opina)
     * @returns {{ accion:'corregir'|'esperar'|'ignorar', motivo:string, destinoId?:string, puertaId?:string, dM?:number }}
     */
    evaluar(m, { fase, puntos, posicion, gps = null } = {}) {
      const no = (motivo, extra = {}) => ({ accion: 'ignorar', motivo, ...extra });
      if (fase !== 'estacion' && fase !== 'anden') return no('fuera_de_estacion');
      if (m?.t !== 'letrero' || !m.texto) return no('no_es_letrero');
      if (m.confiable === false) return no('no_confiable');
      if (!m.punto) return no('sin_punto');
      if (!posicion?.posicionFijada || !Number.isFinite(posicion.x) || !Number.isFinite(posicion.y)) return no('sin_posicion');
      if (m.tam == null) return no('sin_tam');               // Raspberry viejo: no se sabe si está cerca
      if (m.tam < config.TAM_CERCA) return no('letrero_lejos', { tam: m.tam });

      const ref = puntoDelLetrero(m, puntos, posicion);
      if (!ref) return no('fuera_de_zona');
      const { puerta, destino } = ref;
      const t = ahora();
      const dM = Math.round(dist(posicion, destino) * 10) / 10;
      const datos = { destinoId: destino.id, puertaId: puerta.id, dM };

      if (ultima && ultima.destinoId === destino.id && t - ultima.t < config.REPETIR_MS) return no('reciente', datos);
      if (dM < config.YA_ESTA_M) return no('ya_estaba', datos);
      if (dM > config.D_IMPOSIBLE_M) return no('salto_imposible', datos);

      const opinion = gps ? gps(destino) : 'no_sabe';
      if (opinion === 'no') return no('gps_en_desacuerdo', datos);

      let motivo = 'cerca';
      if (dM > config.D_MAX_M && opinion === 'si') {
        motivo = 'confirmado_gps';
      } else if (dM > config.D_MAX_M) {
        const confirma = pendiente && pendiente.destinoId === destino.id && t - pendiente.t <= config.CONFIRMAR_MS;
        if (!confirma) {
          pendiente = { destinoId: destino.id, t };
          return { accion: 'esperar', motivo: 'salto_grande', ...datos };
        }
        motivo = 'confirmado_2_lecturas';
      }
      ultima = { destinoId: destino.id, t };
      pendiente = null;
      return { accion: 'corregir', motivo, ...datos };
    },
    reiniciar() { ultima = null; pendiente = null; },
  };
};

export default crearFusionLetrero;
