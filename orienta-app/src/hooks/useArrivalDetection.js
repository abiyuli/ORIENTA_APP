import { useState, useEffect, useRef, useCallback } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { addTrip } from '../redux/slices/historySlice';
import { FEATURES } from '../config/appConfig';
import RegistroCampo from '../services/registro/RegistroCampo';

import {
  prepararRuta,
  procesarLectura,
  estadoInicial,
  distanciaM,
  APROX_DESTINO_M,
  RADIO_LLEGADA_M,
  MARGEN_PASADA_M,
} from '../services/routing/AvisoParadas';

// Se mantienen los nombres antiguos por compatibilidad.
export const APPROACH_THRESHOLD = APROX_DESTINO_M;
export const ARRIVAL_THRESHOLD = RADIO_LLEGADA_M;
export const STOP_PASS_THRESHOLD = MARGEN_PASADA_M;
export const CHECK_INTERVAL_MS = 3000;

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
  const rutaRef = useRef(null);
  const avisoRef = useRef(estadoInicial());
  const ultimaLecturaRef = useRef(null);

  useEffect(() => { locationRef.current = location; }, [location]);
  useEffect(() => { stopsRef.current = stopsWithCoords; }, [stopsWithCoords]);
  useEffect(() => { routeRef.current = selectedRoute; }, [selectedRoute]);

  // check es estable (solo depende de dispatch) — el intervalo nunca se recrea.
  // La lógica de avisos está en services/routing/AvisoParadas.js (probada con
  // las pruebas de campo del 7/10/2026).
  const check = useCallback(() => {
    const loc = locationRef.current;
    const stops = stopsRef.current;
    const route = routeRef.current;
    const ruta = rutaRef.current;
    if (!stops.length || !loc || !ruta) return;
    // El intervalo vuelve a llamar con la MISMA lectura: no procesarla dos veces.
    if (loc === ultimaLecturaRef.current) return;
    ultimaLecturaRef.current = loc;

    const destination = stops[stops.length - 1];
    const antes = avisoRef.current;
    const { estado: nuevo, eventos } = procesarLectura(ruta, antes, loc);
    avisoRef.current = nuevo;
    if (nuevo.distDestinoM !== null) setDistanceToNext(nuevo.distDestinoM);

    if (nuevo.siguiente !== antes.siguiente) {
      const prox = stops[nuevo.siguiente];
      const pasada = stops[nuevo.siguiente - 1];
      RegistroCampo.anotar('nav_parada', {
        de: antes.siguiente,
        a: nuevo.siguiente,
        proxima: prox?.name ?? null,
        distProximaM: prox?.coords ? Math.round(distanciaM(loc, prox.coords)) : null,
        pasada: pasada?.name ?? null,
        distPasadaM: pasada?.coords ? Math.round(distanciaM(loc, pasada.coords)) : null,
        avanceM: Math.round(nuevo.avance),
        prec: loc.accuracy ?? null,
        vel: loc.speed ?? null,
        lat: loc.latitude,
        lng: loc.longitude,
      });
      currentIndexRef.current = nuevo.siguiente;
      setCurrentStopIndex(nuevo.siguiente);
    }

    if (nuevo.estado !== prevStatusRef.current) {
      RegistroCampo.anotar('nav_estado', {
        de: prevStatusRef.current,
        a: nuevo.estado,
        distDestinoM: nuevo.distDestinoM === null ? null : Math.round(nuevo.distDestinoM),
        prec: loc.accuracy ?? null,
        vel: loc.speed ?? null,
        lat: loc.latitude,
        lng: loc.longitude,
      });
      prevStatusRef.current = nuevo.estado;
      setNavStatus(nuevo.estado);

      // Guardar viaje al llegar (una sola vez por trayecto)
      if (nuevo.estado === 'arrived' && !tripSavedRef.current && FEATURES.historial) {
        tripSavedRef.current = true;
        const durationMin = Math.max(1, Math.round((Date.now() - tripStartRef.current) / 60000));
        dispatch(
          addTrip({
            id: Date.now().toString(),
            line: route?.line ?? '?',
            lineName: route?.name ?? 'Ruta',
            originStation: stops[0]?.name ?? '',
            destinationStation: destination?.name ?? '',
            startTime: tripStartRef.current,
            durationMin,
            stopsCompleted: stops.slice(0, currentIndexRef.current + 1).map((s) => s.name),
          })
        );
      }
    }
    return eventos;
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
    rutaRef.current = stopsWithCoords.length > 1 ? prepararRuta(stopsWithCoords) : null;
    avisoRef.current = { ...estadoInicial(), siguiente: inicial };
    ultimaLecturaRef.current = null;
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
    // Que el avance automático continúe desde aquí (y no lo deshaga).
    const ruta = rutaRef.current;
    avisoRef.current = {
      ...avisoRef.current,
      siguiente: next,
      avance: Math.max(avisoRef.current.avance, ruta ? ruta.acumulada[next - 1] ?? 0 : 0),
    };
    setCurrentStopIndex(next);
  }, []);

  return { navStatus, distanceToNext, currentStopIndex, advanceStop };
};
