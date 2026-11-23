import { useEffect, useRef, useCallback } from 'react';
import { HapticsService } from '../services/haptics/HapticsService';
import { useDispatch, useSelector } from 'react-redux';
import {
  setLocation,
  setNearestStation,
  setLocationError,
  setGPSError,
  setLoading,
  setTracking,
} from '../redux/slices/gpsSlice';
import LocationService from '../services/location/LocationService';
import RegistroCampo from '../services/registro/RegistroCampo';
import stationsData from '../data/metropolitano_lima.json';
import { lineasEnEstacion } from '../services/routing/RoutePlanner';

const toRad = (deg) => (deg * Math.PI) / 180;

const haversineMeters = (lat1, lng1, lat2, lng2) => {
  const R = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

// Precisión (m) con la que ya se confía en el primer cálculo de estación.
// En el Centro, España, Quilca y Central están a 300–400 m entre sí: un primer
// fix de red/caché (hasta 100 m de error) bastaba para elegir la equivocada.
const PRECISION_BUENA_M = 30;
// Si no llega un fix tan bueno, se decide con el mejor recibido tras este tiempo.
const ESPERA_MAX_MS = 8000;
// Después del primer cálculo, solo se recalcula con fixes de esta precisión o mejor.
const PRECISION_ACTUALIZAR_M = 60;
// Histéresis: para cambiar de estación, la nueva debe estar al menos así de más cerca.
const MARGEN_CAMBIO_M = 25;

const estacionMasCercana = (lat, lng) => {
  let nearest = null;
  let minDist = Infinity;
  for (const p of stationsData.paraderos) {
    const d = haversineMeters(lat, lng, p.lat, p.lng);
    if (d < minDist) {
      minDist = d;
      nearest = p;
    }
  }
  return { paradero: nearest, dist: minDist };
};

const aEstacion = (p, dist) => ({
  id: p.id,
  name: p.nombre,
  distance: Math.round(dist),
  lat: p.lat,
  lng: p.lng,
  // Líneas reales que paran en la estación (antes estaba fijo en 'A').
  lines: lineasEnEstacion(p.id).map((l) => l.codigo),
  lineNames: lineasEnEstacion(p.id).map((l) => l.nombre),
});

const fetchNearestStation = async (lat, lng) => {
  const { paradero, dist } = estacionMasCercana(lat, lng);
  return aEstacion(paradero, dist);
};

export { estacionMasCercana, PRECISION_BUENA_M, ESPERA_MAX_MS, MARGEN_CAMBIO_M };

export const useGPS = () => {
  const dispatch = useDispatch();
  const { location, nearestStation, loading, error, lastKnownLocation, isTracking } =
    useSelector((s) => s.gps);

  const stationFetchedRef = useRef(false);
  const estacionRef = useRef(null); // { id, lat, lng }
  const mejorFixRef = useRef(null); // mejor fix antes del primer cálculo
  const esperaRef = useRef(null);

  // Busca la estación más cercana a las coordenadas dadas
  const fetchStation = useCallback(
    async (lat, lng, prec = null) => {
      dispatch(setLoading(true));
      try {
        const station = await fetchNearestStation(lat, lng);
        RegistroCampo.anotar('estacion_cercana', {
          id: station.id,
          nombre: station.name,
          distM: station.distance,
          lat,
          lng,
          prec,
        });
        estacionRef.current = { id: station.id, lat: station.lat, lng: station.lng };
        dispatch(setNearestStation(station));
        await HapticsService.light();
      } catch {
        dispatch(setLocationError('No se pudo encontrar estación cercana.'));
      } finally {
        dispatch(setLoading(false));
      }
    },
    [dispatch]
  );

  // Inicia el tracking continuo al montar, lo detiene al desmontar
  useEffect(() => {
    dispatch(setTracking(true));
    dispatch(setLoading(true));
    stationFetchedRef.current = false;

    const unsubscribe = LocationService.watchPosition(
      (loc) => {
        dispatch(
          setLocation({
            latitude: loc.latitude,
            longitude: loc.longitude,
            accuracy: loc.accuracy,
            speed: loc.speed ?? null,
            timestamp: new Date().toISOString(),
          })
        );

        const prec = loc.accuracy ?? 999;

        // 1) Primer cálculo: esperar un fix preciso (o el mejor en ESPERA_MAX_MS).
        if (!stationFetchedRef.current) {
          if (!mejorFixRef.current || prec < mejorFixRef.current.prec) {
            mejorFixRef.current = { lat: loc.latitude, lng: loc.longitude, prec };
          }
          const decidir = () => {
            if (stationFetchedRef.current || !mejorFixRef.current) return;
            stationFetchedRef.current = true;
            clearTimeout(esperaRef.current);
            const f = mejorFixRef.current;
            RegistroCampo.anotar('primer_fix', { prec: f.prec });
            fetchStation(f.lat, f.lng, f.prec);
          };
          if (prec <= PRECISION_BUENA_M) decidir();
          else if (!esperaRef.current) esperaRef.current = setTimeout(decidir, ESPERA_MAX_MS);
          return;
        }

        // 2) Luego: si el fix es bueno y otra estación queda claramente más cerca, cambiar.
        const actual = estacionRef.current;
        if (!actual || prec > PRECISION_ACTUALIZAR_M) return;
        const { paradero, dist } = estacionMasCercana(loc.latitude, loc.longitude);
        if (!paradero || paradero.id === actual.id) return;
        const distActual = haversineMeters(loc.latitude, loc.longitude, actual.lat, actual.lng);
        if (distActual - dist < MARGEN_CAMBIO_M) return;
        RegistroCampo.anotar('estacion_cambio', { de: actual.id, a: paradero.id, prec });
        estacionRef.current = { id: paradero.id, lat: paradero.lat, lng: paradero.lng };
        dispatch(setNearestStation(aEstacion(paradero, dist)));
      },
      (err) => {
        RegistroCampo.error('gps', err);
        dispatch(setGPSError(err.message));
      }
    );

    return () => {
      clearTimeout(esperaRef.current);
      esperaRef.current = null;
      mejorFixRef.current = null;
      if (unsubscribe) unsubscribe();
      dispatch(setTracking(false));
    };
  }, [dispatch, fetchStation]);

  // Retry: re-busca la estación con la última ubicación conocida
  const retry = useCallback(() => {
    stationFetchedRef.current = false;
    const coords = location ?? lastKnownLocation;
    if (coords) {
      fetchStation(coords.latitude, coords.longitude);
    }
  }, [location, lastKnownLocation, fetchStation]);

  return { location, nearestStation, loading, error, lastKnownLocation, isTracking, retry };
};
