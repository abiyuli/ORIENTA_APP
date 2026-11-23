/**
 * Dos viajes SIMULADOS para revisar la pantalla Historial cuando aún no hay
 * viajes reales (FEATURES.historialDemo). Se arman con el planificador, así
 * las paradas y colores son los de verdad. No se guardan en el teléfono.
 */
import { estacionPorNombre, sugerirRutas } from '../services/routing/RoutePlanner';

const viaje = (id, desde, hacia, haceMs, durationMin) => {
  const o = estacionPorNombre(desde);
  const d = estacionPorNombre(hacia);
  const [r] = o && d ? sugerirRutas(o.id, d.id, { fecha: new Date('2026-10-07T08:00:00-05:00') }) : [];
  if (!r) return null;
  return {
    id,
    simulado: true,
    line: r.line,
    color: r.color,
    lineName: r.name,
    originStation: r.origen.name,
    destinationStation: r.destino.name,
    startTime: Date.now() - haceMs,
    durationMin,
    stopsCompleted: r.stops,
  };
};

export const viajesSimulados = () =>
  [
    viaje('sim-1', 'UNI', 'Central', 2 * 3600_000, 24),
    viaje('sim-2', 'Central', 'Angamos', 26 * 3600_000, 19),
  ].filter(Boolean);
