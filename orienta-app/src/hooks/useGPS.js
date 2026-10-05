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

const fetchNearestStation = async (lat, lng) => {
  let nearest = null;
  let minDist = Infinity;
  for (const p of stationsData.paraderos) {
    const d = haversineMeters(lat, lng, p.lat, p.lng);
    if (d < minDist) {
      minDist = d;
      nearest = p;
    }
  }
  return {
    id: nearest.id,
    name: nearest.nombre,
    distance: Math.round(minDist),
    // Líneas reales que paran en la estación (antes estaba fijo en 'A').
    lines: lineasEnEstacion(nearest.id).map((l) => l.codigo),
    lineNames: lineasEnEstacion(nearest.id).map((l) => l.nombre),
  };
};

export const useGPS = () => {
  const dispatch = useDispatch();
  const { location, nearestStation, loading, error, lastKnownLocation, isTracking } =
    useSelector((s) => s.gps);

  const stationFetchedRef = useRef(false);

  // Busca la estación más cercana a las coordenadas dadas
  const fetchStation = useCallback(
    async (lat, lng) => {
      dispatch(setLoading(true));
      try {
        const station = await fetchNearestStation(lat, lng);
        RegistroCampo.anotar('estacion_cercana', {
          id: station.id,
          nombre: station.name,
          distM: station.distance,
          lat,
          lng,
        });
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
            timestamp: new Date().toISOString(),
          })
        );

        // Fetch de estación solo en el primer fix GPS
        if (!stationFetchedRef.current) {
          stationFetchedRef.current = true;
          RegistroCampo.anotar('primer_fix', { prec: loc.accuracy ?? null });
          fetchStation(loc.latitude, loc.longitude);
        }
      },
      (err) => {
        RegistroCampo.error('gps', err);
        dispatch(setGPSError(err.message));
      }
    );

    return () => {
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
