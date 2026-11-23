import { useMemo } from 'react';
import { useSelector } from 'react-redux';
import { estacionPorNombre } from '../services/routing/RoutePlanner';

// Paraderos reales — Ruta A: Estación Central ↔ Naranjal
const MOCK_COORDS = {
  'Estación Central':  { latitude: -12.0558, longitude: -77.0368 },
  'Colmena':           { latitude: -12.0492, longitude: -77.0353 },
  'Jirón de la Unión': { latitude: -12.0458, longitude: -77.0336 },
  'Tacna':             { latitude: -12.0428, longitude: -77.0375 },
  'Ramón Castilla':    { latitude: -12.0398, longitude: -77.0392 },
  'Caquetá':           { latitude: -12.0333, longitude: -77.0425 },
  'Parque del Trabajo':{ latitude: -12.0256, longitude: -77.0456 },
  'Estación UNI':      { latitude: -12.0183, longitude: -77.0489 },
  'Honorio Delgado':   { latitude: -12.0112, longitude: -77.0503 },
  'El Milagro':        { latitude: -12.0045, longitude: -77.0521 },
  'Tomás Valle':       { latitude: -11.9967, longitude: -77.0541 },
  'Los Jazmines':      { latitude: -11.9892, longitude: -77.0560 },
  'Independencia':     { latitude: -11.9821, longitude: -77.0578 },
  'Pacífico':          { latitude: -11.9754, longitude: -77.0594 },
  'Izaguirre':         { latitude: -11.9688, longitude: -77.0611 },
  'Naranjal': { latitude: -11.9583, longitude: -77.0637 },
};

// Primero los 44 paraderos de metropolitano_lima.json; si no, la tabla de arriba.
const getCoords = (name) => {
  const e = estacionPorNombre(name);
  if (e) return { latitude: e.lat, longitude: e.lng };
  return MOCK_COORDS[name] ?? { latitude: -12.0464, longitude: -77.0428 };
};

/**
 * Punto donde para el bus en ESE sentido (medido en campo el 7/10/2026): en la
 * Vía Expresa el bus hacia el norte para ~150 m más al norte que el bus hacia
 * el sur. El sentido de cada parada sale de la siguiente (o de la anterior).
 */
export const coordenadasPorSentido = (names) => {
  const base = names.map(getCoords);
  return names.map((name, k) => {
    const sigue = base[k + 1];
    const viene = base[k - 1];
    let sentido = null;
    if (sigue) sentido = sigue.latitude < base[k].latitude ? 'Norte a Sur' : 'Sur a Norte';
    else if (viene) sentido = base[k].latitude < viene.latitude ? 'Norte a Sur' : 'Sur a Norte';
    const anden = sentido ? estacionPorNombre(name)?.andenes?.[sentido] : null;
    return anden ? { latitude: anden.lat, longitude: anden.lng } : base[k];
  });
};

/**
 * Enriquece los paraderos del route con coordenadas GPS
 * y expone la ubicación actual desde Redux.
 */
export const useNavigationLogic = (route) => {
  const { location } = useSelector((s) => s.gps);

  const stopsWithCoords = useMemo(() => {
    if (!route?.stops?.length) return [];
    const coords = coordenadasPorSentido(route.stops);
    return route.stops.map((name, k) => ({ name, coords: coords[k] }));
  }, [route]);

  const destination = stopsWithCoords[stopsWithCoords.length - 1] ?? null;

  return { stopsWithCoords, destination, currentPosition: location };
};
