import * as Location from 'expo-location';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { FEATURES } from '../../config/appConfig';
import RegistroCampo from '../registro/RegistroCampo';
import AuraService from '../aura/AuraService';

// ── Recorrido simulado ───────────────────────────────────────────────────────
// La navegación le pasa las paradas de la ruta elegida; el GPS simulado las
// recorre (con puntos intermedios, como un bus de verdad). Sin recorrido,
// cicla la Línea A como antes. El GPS real ignora esto.
let recorridoSimulado = null;
let indiceSimulado = 0;

const densificar = (puntos, intermedios = 4) => {
  const out = [];
  for (let i = 0; i < puntos.length; i++) {
    const a = puntos[i];
    out.push({ latitude: a.latitude, longitude: a.longitude, accuracy: 10 });
    const b = puntos[i + 1];
    if (!b) break;
    for (let k = 1; k <= intermedios; k++) {
      const t = k / (intermedios + 1);
      out.push({
        latitude: a.latitude + (b.latitude - a.latitude) * t,
        longitude: a.longitude + (b.longitude - a.longitude) * t,
        accuracy: 12,
      });
    }
  }
  return out;
};

// ── Implementación real — usa expo-location ───────────────────────────────────
class LocationServiceReal {
  simularRecorrido() {}
  terminarSimulacion() {}

  async requestPermission() {
    const { status } = await Location.requestForegroundPermissionsAsync();
    return status === 'granted';
  }

  async getCurrentPosition() {
    const result = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
    });
    return {
      latitude: result.coords.latitude,
      longitude: result.coords.longitude,
      accuracy: result.coords.accuracy,
      timestamp: result.timestamp,
    };
  }

  watchPosition(onSuccess, onError) {
    let subscription = null;
    let cancelado = false;

    const entregar = (loc) => {
      RegistroCampo.gps(loc);
      onSuccess(loc);
    };

    // expo-location: SE PAUSA cuando la app sale de pantalla (pantalla apagada,
    // celular en el bolsillo). Queda solo como respaldo.
    const conExpo = async () => {
      const sub = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.High,
          // En un bus a 40 km/h, 5 s son ~55 m: se pasaba de largo las
          // paradas. Cada 2 s o 5 m da margen para avisar a tiempo.
          timeInterval: 2000,
          distanceInterval: 5,
        },
        (result) =>
          entregar({
            latitude: result.coords.latitude,
            longitude: result.coords.longitude,
            accuracy: result.coords.accuracy,
            speed: result.coords.speed,
            heading: result.coords.heading,
            altitude: result.coords.altitude,
            timestamp: result.timestamp,
          })
      );
      if (cancelado) sub.remove();
      else subscription = sub;
    };

    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          onError(new Error('Permiso de ubicación denegado. Actívalo en Configuración.'));
          return;
        }
        if (cancelado) return;
        // GPS nativo de ORIENTA: sigue llegando con la pantalla apagada
        // mientras el viaje tenga activo el servicio en primer plano.
        if (AuraService.tieneGpsNativo) {
          const nativo = AuraService.suscribirUbicacion(entregar, { intervaloMs: 1000 });
          subscription = { remove: nativo.quitar };
          const ok = await nativo.inicio;
          RegistroCampo.anotar('gps_fuente', { fuente: ok ? 'nativo' : 'expo (respaldo)' });
          if (ok || cancelado) return;
          nativo.quitar();
          subscription = null;
        }
        await conExpo();
      } catch (error) {
        RegistroCampo.error('gps', error);
        onError(error);
      }
    })();

    return () => {
      cancelado = true;
      subscription?.remove();
    };
  }
}

// ── Mock para Expo Go / desarrollo ───────────────────────────────────────────
// Simula movimiento a lo largo del Metropolitano de Lima (Naranjal → Angamos)
class LocationServiceMock {
  /** @param {{latitude:number, longitude:number}[]} puntos paradas de la ruta, en orden */
  simularRecorrido(puntos) {
    const validos = (puntos ?? []).filter((p) => p && Number.isFinite(p.latitude));
    recorridoSimulado = validos.length > 1 ? densificar(validos) : null;
    indiceSimulado = 0;
  }

  terminarSimulacion() {
    recorridoSimulado = null;
    indiceSimulado = 0;
  }

  async requestPermission() { return true; }

  async getCurrentPosition() {
    return {
      latitude: -12.0558, // Estación Central
      longitude: -77.0368,
      accuracy: 10,
      timestamp: Date.now(),
    };
  }

  watchPosition(onSuccessOriginal, _onError) {
    const onSuccess = (loc) => {
      RegistroCampo.gps({ ...loc, timestamp: Date.now() }, { simulado: true });
      onSuccessOriginal(loc);
    };
    // Ruta A real: Estación Central → Naranjal — se ciclan cada 5s
    const mockLocations = [
      { latitude: -12.0558, longitude: -77.0368, accuracy: 10 }, // Estación Central
      { latitude: -12.0492, longitude: -77.0353, accuracy: 11 }, // Colmena
      { latitude: -12.0458, longitude: -77.0336, accuracy: 10 }, // Jirón de la Unión
      { latitude: -12.0428, longitude: -77.0375, accuracy: 9  }, // Tacna
      { latitude: -12.0398, longitude: -77.0392, accuracy: 11 }, // Ramón Castilla
      { latitude: -12.0333, longitude: -77.0425, accuracy: 10 }, // Caquetá
      { latitude: -12.0256, longitude: -77.0456, accuracy: 12 }, // Parque del Trabajo
      { latitude: -12.0183, longitude: -77.0489, accuracy: 10 }, // Estación UNI
      { latitude: -12.0112, longitude: -77.0503, accuracy: 11 }, // Honorio Delgado
      { latitude: -12.0045, longitude: -77.0521, accuracy: 10 }, // El Milagro
      { latitude: -11.9967, longitude: -77.0541, accuracy: 9  }, // Tomás Valle
      { latitude: -11.9892, longitude: -77.0560, accuracy: 11 }, // Los Jazmines
      { latitude: -11.9821, longitude: -77.0578, accuracy: 10 }, // Independencia
      { latitude: -11.9754, longitude: -77.0594, accuracy: 12 }, // Pacífico
      { latitude: -11.9688, longitude: -77.0611, accuracy: 10 }, // Izaguirre
      { latitude: -11.9583, longitude: -77.0637, accuracy: 11 }, // Naranjal
    ];

    let index = 0;

    // Primera ubicación inmediata, luego cicla
    onSuccess(mockLocations[0]);

    const interval = setInterval(() => {
      if (recorridoSimulado) {
        // Recorre la ruta elegida y se queda en la última parada.
        indiceSimulado = Math.min(indiceSimulado + 1, recorridoSimulado.length - 1);
        onSuccess(recorridoSimulado[indiceSimulado]);
        return;
      }
      index = (index + 1) % mockLocations.length;
      onSuccess(mockLocations[index]);
    }, 3000);

    return () => clearInterval(interval);
  }
}

// Antes: __DEV__ ? mock : real. Pero una app compilada en modo debug también es
// __DEV__, y el GPS quedaba simulado en el celular. Ahora se decide por entorno.
const enExpoGo = Constants.executionEnvironment === 'storeClient';
export const GPS_SIMULADO = FEATURES.gpsSimulado ?? (enExpoGo || Platform.OS === 'web');

const LocationService = GPS_SIMULADO ? new LocationServiceMock() : new LocationServiceReal();

export { LocationService };
export default LocationService;
