/**
 * GPS vs PASOS dentro de la estación (en silencio).
 *
 * Cada 2 s se compara la posición que dicen los pasos (AURA, x/y en metros del mapa) con la
 * del GPS. No se dice nada: queda en el registro ("gps_vs_pasos") y sirve de segunda opinión
 * para la fusión con letreros (FusionLetrero):
 *   - si el GPS es bueno y está de acuerdo con el letrero, un salto grande se acepta sin
 *     esperar a una 2.ª lectura;
 *   - si el GPS es bueno y dice que el letrero está muy lejos, la corrección se descarta.
 *
 * Cómo se comparan sin conocer la orientación exacta del mapa: el mapa grabado a pasos
 * puede estar girado (la brújula se desvía dentro de la estación), así que lo fiable es la
 * DISTANCIA DESDE EL ANCLA (el primer GPS bueno con la posición fijada, normalmente en la
 * entrada). En un pasillo recto eso es "cuánto avanzaste", y no depende del giro del mapa.
 * También se guarda la diferencia 2D (este/norte) por si el mapa sí está bien orientado.
 *
 * Bajo techo el GPS suele ser malo (15–40 m): solo se usa con precisión <= PREC_MAX_M.
 *
 * Lógica pura: se prueba sin teléfono.
 */
import { distanciaMetros } from '../routing/RoutePlanner';

export const COMPARADOR_GPS = {
  PERIODO_MS: 2000,
  PREC_MAX_M: 12,      // peor que esto, el GPS no opina
  VIEJO_MS: 6000,      // una lectura más vieja que esto no cuenta
  MARGEN_M: 6,         // tolerancia extra al comparar (pasos + GPS)
};

/** lat/lng → metros este/norte respecto de un ancla. */
export const aLocal = (ancla, p) => {
  const este = Math.sign(p.lng - ancla.lng) * distanciaMetros(ancla.lat, ancla.lng, ancla.lat, p.lng);
  const norte = Math.sign(p.lat - ancla.lat) * distanciaMetros(ancla.lat, ancla.lng, p.lat, ancla.lng);
  return { x: este, y: norte };
};

export const crearComparadorGps = ({ ahora = () => Date.now(), config = COMPARADOR_GPS } = {}) => {
  let ancla = null;   // { gps:{lat,lng}, pos:{x,y} }
  let ultima = null;  // última comparación

  // El store guarda la hora como texto ISO (useGPS); el servicio, en milisegundos.
  const horaDe = (g) => (typeof g.timestamp === 'string' ? Date.parse(g.timestamp) : g.timestamp);
  const gpsBueno = (g, t) => {
    if (!g || !Number.isFinite(g.latitude) || !Number.isFinite(g.longitude)) return false;
    if ((g.accuracy ?? 999) > config.PREC_MAX_M) return false;
    const h = horaDe(g);
    return !Number.isFinite(h) || t - h <= config.VIEJO_MS;
  };

  return {
    /**
     * Una muestra (cada PERIODO_MS).
     * @param {{latitude,longitude,accuracy,timestamp?}|null} gps
     * @param {{x,y,posicionFijada}|null} pos  posición por pasos
     * @returns {object|null} la comparación (para el registro) o null si no se pudo
     */
    muestra(gps, pos) {
      const t = ahora();
      if (!pos?.posicionFijada || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null;
      if (!gpsBueno(gps, t)) return null;
      const g = { lat: gps.latitude, lng: gps.longitude };
      if (!ancla) {
        ancla = { gps: g, pos: { x: pos.x, y: pos.y }, prec: gps.accuracy };
        ultima = { t, anclado: true, prec: gps.accuracy };
        return ultima;
      }
      const l = aLocal(ancla.gps, g);
      const avanceGps = Math.hypot(l.x, l.y);
      const avancePasos = Math.hypot(pos.x - ancla.pos.x, pos.y - ancla.pos.y);
      const dx = pos.x - ancla.pos.x - l.x;
      const dy = pos.y - ancla.pos.y - l.y;
      ultima = {
        t,
        prec: Math.round(gps.accuracy * 10) / 10,
        avanceGpsM: Math.round(avanceGps * 10) / 10,
        avancePasosM: Math.round(avancePasos * 10) / 10,
        difAvanceM: Math.round((avancePasos - avanceGps) * 10) / 10,
        dif2dM: Math.round(Math.hypot(dx, dy) * 10) / 10,
      };
      return ultima;
    },

    /**
     * ¿El GPS está de acuerdo con que la persona está en el punto (x,y) del mapa?
     * @returns {'si'|'no'|'no_sabe'}
     */
    opina(punto) {
      const t = ahora();
      if (!ancla || !ultima || ultima.anclado || t - ultima.t > config.VIEJO_MS || !punto) return 'no_sabe';
      const avancePunto = Math.hypot(punto.x - ancla.pos.x, punto.y - ancla.pos.y);
      const tolerancia = ultima.prec + (ancla.prec ?? 0) + config.MARGEN_M;
      return Math.abs(avancePunto - ultima.avanceGpsM) <= tolerancia ? 'si' : 'no';
    },

    ultima: () => ultima,
    reiniciar() { ancla = null; ultima = null; },
  };
};

export default crearComparadorGps;
