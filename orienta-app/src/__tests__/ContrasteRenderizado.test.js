// Revisión automática de accesibilidad (TalkBack) de las pantallas para el
// usuario final. Reglas:
//  1. Todo lo tocable tiene nombre (accessibilityLabel o texto) y rol.
//  2. Ningún elemento tocable queda DENTRO de un contenedor accesible
//     (en Android, TalkBack agrupa el contenedor y no llega al botón).
//  3. Textos ≥ 18 y botones ≥ 50 dp (requisito ORIENTA), contraste ≥ 7:1.
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-network', () => ({ getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }) }));
jest.mock('../services/location/LocationService', () => {
  const svc = { watchPosition: () => () => {}, simularRecorrido: () => {}, terminarSimulacion: () => {}, getCurrentPosition: async () => null };
  return { __esModule: true, default: svc, LocationService: svc, GPS_SIMULADO: true };
});
// Cámara del pecho: un Pi falso que conecta al toque y sin temporizadores
// (el mock de BLETestService deja intervalos vivos y Jest no terminaba).
jest.mock('../services/bluetooth/BLETestService', () => {
  const ble = {
    scan: async () => ({ id: 'pi', name: 'ORIENTA-PI' }),
    connect: async () => true,
    send: async () => 0,
    disconnect: async () => {},
  };
  return { __esModule: true, default: ble, BLETestService: ble };
});
// Contraste ≥ 7:1 de CADA texto de las pantallas de la app final, sobre el fondo que
// realmente tiene detrás (el backgroundColor del contenedor más cercano), en modo
// claro y oscuro. Complementa la prueba de pares de colores de Accesibilidad.test.js.
let mockEsquema = 'light';
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => mockEsquema }));
import React from 'react';
import { Provider } from 'react-redux';
import { render, act, waitFor } from '@testing-library/react-native';
import { store } from '../redux/store';
import { setNearestStation, setLoading } from '../redux/slices/gpsSlice';
import HomeScreen from '../screens/HomeScreen';
import SelectRouteScreen from '../screens/SelectRouteScreen';
import NavigationScreen from '../screens/NavigationScreen';
import OnboardingScreen from '../screens/OnboardingScreen';
import LegalScreen from '../screens/LegalScreen';
import ElegirFavoritasScreen from '../screens/ElegirFavoritasScreen';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import { sugerirRutas, estacionPorNombre } from '../services/routing/RoutePlanner';
import { COLORS } from '../utils/constants';
import { auditarContraste } from '../utils/contraste';
import RegistroCampo from '../services/registro/RegistroCampo';
import AuraService from '../services/aura/AuraService';

afterAll(async () => { await AuraService.cancelarNavegacion(); RegistroCampo._detener(); });
beforeEach(() => jest.spyOn(AudioFeedbackService, 'speak').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

const nav = { navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn(), reset: jest.fn(), addListener: () => () => {}, canGoBack: () => true };
const conStore = (el) => <Provider store={store}>{el}</Provider>;

const auditar = auditarContraste;

const pantallas = async () => {
  const origen = estacionPorNombre('UNI');
  const destino = estacionPorNombre('Central');
  const [ruta] = sugerirRutas(origen.id, destino.id, { fecha: new Date('2026-10-06T08:00:00-05:00') });
  const out = [];
  const fondo = mockEsquema === 'dark' ? COLORS.backgroundDark : COLORS.background;
  let s = render(conStore(<HomeScreen navigation={nav} />));
  act(() => { store.dispatch(setLoading(false)); store.dispatch(setNearestStation({ id: 'parada_uni', name: 'UNI', distance: 120, lines: [] })); });
  await waitFor(() => s.getByText(/UNI/));
  out.push(...auditar(s, `Inicio (${mockEsquema})`, fondo)); s.unmount();
  s = render(conStore(<SelectRouteScreen navigation={nav} route={{ params: { station: { id: 'parada_uni', name: 'UNI' } } }} />));
  await waitFor(() => s.getByLabelText('Destino'));
  out.push(...auditar(s, `Elegir destino (${mockEsquema})`, fondo)); s.unmount();
  s = render(conStore(<NavigationScreen navigation={nav} route={{ params: { route: ruta, station: { id: origen.id, name: 'UNI' } } }} />));
  await waitFor(() => s.getByLabelText(/Próxima parada/));
  out.push(...auditar(s, `Navegación (${mockEsquema})`, fondo)); s.unmount();
  s = render(conStore(<OnboardingScreen navigation={nav} />));
  out.push(...auditar(s, `Tutorial (${mockEsquema})`, fondo)); s.unmount();
  s = render(conStore(<LegalScreen navigation={nav} route={{ params: {} }} />));
  out.push(...auditar(s, `Privacidad y términos (${mockEsquema})`, fondo)); s.unmount();
  s = render(conStore(<ElegirFavoritasScreen navigation={nav} route={{ params: { station: null } }} />));
  out.push(...auditar(s, `Favoritas (${mockEsquema})`, fondo)); s.unmount();
  return out;
};

test('contraste ≥ 7:1 de todos los textos, modo claro', async () => {
  mockEsquema = 'light';
  const malos = await pantallas();
  if (malos.length) console.log(malos.join('\n'));
  expect(malos).toEqual([]);
});

test('contraste ≥ 7:1 de todos los textos, modo oscuro', async () => {
  mockEsquema = 'dark';
  const malos = await pantallas();
  if (malos.length) console.log(malos.join('\n'));
  expect(malos).toEqual([]);
});
