import { useState, useEffect, useRef, useCallback } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { addTrip } from '../redux/slices/historySlice';
import { calculateDistance } from '../utils/formatters';
import RegistroCampo from '../services/registro/RegistroCampo';

export const APPROACH_THRESHOLD = 200; // metros — aviso "prepárate para bajar" (spec: 100–200 m)
export const ARRIVAL_THRESHOLD = 50;   // metros — llegada al destino
export const STOP_PASS_THRESHOLD = 60; // metros — se da por pasada una parada intermedia
export const CHECK_INTERVAL_MS = 3000;

// Metros en un plano local alrededor de `o` (suficiente para unos km).
const aPlano = (o, p) => ({
  x: (p.longitude - o.longitude) * Math.cos((o.latitude * Math.PI) / 180) * 111320,
  y: (p.latitude - o.latitude) * 110540,
});

/** Distancia (m) de `p` al segmento a–b, y avance t∈[0,1] sobre él. */
const aSegmento = (p, a, b) => {
  const A = aPlano(p, a);
  const B = aPlano(p, b);
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const L2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, -(A.x * dx + A.y * dy) / L2));
  const x = A.x + t * dx;
  const y = A.y + t * dy;
  return { d: Math.hypot(x, y), t };
};

/**
 * Índice de la próxima parada (nunca retrocede).
 * @param actual índice actual (1 = la primera después del origen)
 */
export const siguienteParada = (loc, stops, actual) => {
  const ultima = stops.length - 1;
  if (ultima < 1) return actual;
  let mejor = null;
  for (let k = Math.max(0, actual - 1); k < ultima; k++) {
    const a = stops[k]?.coords;
    const b = stops[k + 1]?.coords;
    if (!a || !b) continue;
    const s = aSegmento(loc, a, b);
    if (!mejor || s.d < mejor.d - 1) mejor = { ...s, k };
  }
  if (!mejor) return actual;
  let siguiente = mejor.k + 1;
  // Ya encima de esa parada (y no es el destino): la próxima es la otra.
  const fin = stops[siguiente].coords;
  if (siguiente < ultima && calculateDistance(loc.latitude, loc.longitude, fin.latitude, fin.longitude) < STOP_PASS_THRESHOLD) {
    siguiente += 1;
  }
  return Math.max(actual, siguiente);
};

/**
 * Verifica cada 10s la distancia al destino usando el GPS de Redux
 * (ya actualizado por useGPS — sin llamadas duplicadas al hardware).
 *
 * Al llegar: guarda el viaje en historial automáticamente.
 * Devuelve { navStatus, distanceToNext, currentStopIndex, advanceStop }
 *
 * navStatus: 'in_route' | 'approaching' | 'arrived'
 */
export const useArrivalDetection = (stopsWithCoords = []) => {
  const dispatch = useDispatch();
  const location = useSelector((s) => s.gps.location);
  const selectedRoute = useSelector((s) => s.route.selectedRoute);

  const [navStatus, setNavStatus] = useState('in_route');
  const [distanceToNext, setDistanceToNext] = useState(null);
  const [currentStopIndex, setCurrentStopIndex] = useState(1); // 0 = origen (ya está ahí)

  // Refs para leer datos actuales dentro del intervalo sin recrearlo
  const locationRef = useRef(location);
  const stopsRef = useRef(stopsWithCoords);
  const routeRef = useRef(selectedRoute);
  const prevStatusRef = useRef('in_route');
  const currentIndexRef = useRef(0);
  const tripSavedRef = useRef(false);
  const tripStartRef = useRef(Date.now());
  const intervalRef = useRef(null);

  useEffect(() => { locationRef.current = location; }, [location]);
  useEffect(() => { stopsRef.current = stopsWithCoords; }, [stopsWithCoords]);
  useEffect(() => { routeRef.current = selectedRoute; }, [selectedRoute]);

  // check es estable (solo depende de dispatch) — el intervalo nunca se recrea
  const check = useCallback(() => {
    const loc = locationRef.current;
    const stops = stopsRef.current;
    const route = routeRef.current;

    if (!stops.length || !loc) return;

    const destination = stops[stops.length - 1];
    if (!destination?.coords) return;

    const dist = calculateDistance(
      loc.latitude, loc.longitude,
      destination.coords.latitude, destination.coords.longitude
    );
    setDistanceToNext(dist);

    const newStatus =
      dist < ARRIVAL_THRESHOLD ? 'arrived'
      : dist < APPROACH_THRESHOLD ? 'approaching'
      : 'in_route';

    if (newStatus !== prevStatusRef.current) {
      RegistroCampo.anotar('nav_estado', {
        de: prevStatusRef.current,
        a: newStatus,
        distDestinoM: Math.round(dist),
        prec: loc.accuracy ?? null,
        lat: loc.latitude,
        lng: loc.longitude,
      });
      prevStatusRef.current = newStatus;
      setNavStatus(newStatus);

      // Guardar viaje al llegar (una sola vez por trayecto)
      if (newStatus === 'arrived' && !tripSavedRef.current) {
        tripSavedRef.current = true;
        const durationMin = Math.max(1, Math.round((Date.now() - tripStartRef.current) / 60000));
        dispatch(
          addTrip({
            id: Date.now().toString(),
            line: route?.line ?? '?',
            lineName: route?.name ?? 'Ruta',
            originStation: stops[0]?.name ?? '',
            destinationStation: destination.name ?? '',
            startTime: tripStartRef.current,
            durationMin,
            stopsCompleted: stops
              .slice(0, currentIndexRef.current + 1)
              .map((s) => s.name),
          })
        );
      }
    }

    // Avanzar el índice (currentStopIndex = próxima parada por alcanzar).
    // Antes solo avanzaba si una lectura caía a <30 m de la parada, y con
    // lecturas cada 10 s el bus pasaba de largo: solo "funcionaba" con el GPS
    // simulado de la Línea A, que salta exactamente sobre cada estación.
    // Ahora: (a) parada a <60 m → pasada; (b) si estamos más cerca de una
    // parada posterior que de la esperada, las anteriores ya se pasaron.
    // Se ubica al usuario en el TRAMO de la ruta más cercano (entre dos
    // paradas); la próxima parada es el final de ese tramo. Solo avanza.
    const actual = siguienteParada(loc, stops, currentIndexRef.current);
    if (actual !== currentIndexRef.current) {
      const prox = stops[actual];
      const pasada = stops[actual - 1];
      RegistroCampo.anotar('nav_parada', {
        de: currentIndexRef.current,
        a: actual,
        proxima: prox?.name ?? null,
        distProximaM: prox?.coords
          ? Math.round(calculateDistance(loc.latitude, loc.longitude, prox.coords.latitude, prox.coords.longitude))
          : null,
        pasada: pasada?.name ?? null,
        distPasadaM: pasada?.coords
          ? Math.round(calculateDistance(loc.latitude, loc.longitude, pasada.coords.latitude, pasada.coords.longitude))
          : null,
        prec: loc.accuracy ?? null,
        lat: loc.latitude,
        lng: loc.longitude,
      });
      currentIndexRef.current = actual;
      setCurrentStopIndex(actual);
    }
  }, [dispatch]);

  // Revisar también en cada lectura nueva del GPS (no solo cada 3 s).
  useEffect(() => { check(); }, [location, check]);

  // Reinicia todo y arranca el intervalo cuando cambia la ruta
  useEffect(() => {
    setNavStatus('in_route');
    // Se sube en el origen (índice 0): la próxima parada es la 1.
    const inicial = Math.min(1, Math.max(0, stopsWithCoords.length - 1));
    setCurrentStopIndex(inicial);
    prevStatusRef.current = 'in_route';
    currentIndexRef.current = inicial;
    tripSavedRef.current = false;
    tripStartRef.current = Date.now();

    check();
    intervalRef.current = setInterval(check, CHECK_INTERVAL_MS);
    return () => clearInterval(intervalRef.current);
  }, [check, stopsWithCoords]); // stopsWithCoords cambia solo si cambia la ruta

  // Avance manual (botón del overlay)
  const advanceStop = useCallback(() => {
    const next = Math.min(currentIndexRef.current + 1, stopsRef.current.length - 1);
    RegistroCampo.anotar('nav_parada', { de: currentIndexRef.current, a: next, manual: true });
    currentIndexRef.current = next;
    setCurrentStopIndex(next);
  }, []);

  return { navStatus, distanceToNext, currentStopIndex, advanceStop };
};
