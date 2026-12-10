jest.mock('expo-file-system', () => {
  const archivos = new Map();
  const unir = (p) => p.map((x) => (typeof x === 'string' ? x : x.uri)).join('/');
  class File { constructor(...p) { this.uri = unir(p); this.name = this.uri.split('/').pop(); }
    get size() { return (archivos.get(this.uri) ?? '').length; } get lastModified() { return 0; }
    create() { archivos.set(this.uri, ''); } write(t, o = {}) { archivos.set(this.uri, (o.append ? archivos.get(this.uri) ?? '' : '') + t); }
    async text() { return archivos.get(this.uri) ?? ''; } delete() { archivos.delete(this.uri); } }
  class Directory { constructor(...p) { this.uri = unir(p); } get exists() { return true; } create() {}
    list() { return [...archivos.keys()].filter((k) => k.startsWith(this.uri + '/')).map((k) => new File(k)); } }
  return { File, Directory, Paths: { document: new Directory('doc') } };
});
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'), useFocusEffect: (cb) => { require('react').useEffect(cb, []); } }));
jest.mock('expo-network', () => ({ getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }) }));
jest.mock('../services/bluetooth/BLETestService', () => {
  const ble = { scan: async () => ({ id: 'pi', name: 'ORIENTA-PI' }), connect: async () => true, send: async () => 0, disconnect: async () => {} };
  return { __esModule: true, default: ble, BLETestService: ble };
});
// Contraste ≥ 7:1 de las pantallas del EQUIPO (app de calibración) y de los avisos,
// en modo claro y oscuro: historial, registros, prueba interior, prueba Bluetooth,
// marcas Parada/Falla, cámara simulada, mini mapa y aviso de llegada.
let mockEsquema = 'light';
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => mockEsquema }));
import React from 'react';
import { Provider } from 'react-redux';
import { render, act, waitFor } from '@testing-library/react-native';
import { store } from '../redux/store';
import HistoryScreen from '../screens/HistoryScreen';
import RegistrosScreen from '../screens/RegistrosScreen';
import PruebaInteriorScreen from '../screens/PruebaInteriorScreen';
import BLETestScreen from '../screens/BLETestScreen';
import MarcasDePrueba from '../components/navigation/MarcasDePrueba';
import CamaraSimuladaPanel from '../components/navigation/CamaraSimuladaPanel';
import MiniMapaInterior from '../components/navigation/MiniMapaInterior';
import ArrivalAlert from '../components/navigation/ArrivalAlert';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import { COLORS } from '../utils/constants';
import { auditarContraste } from '../utils/contraste';
import RegistroCampo from '../services/registro/RegistroCampo';
import AuraService from '../services/aura/AuraService';

afterAll(async () => { await AuraService.cancelarNavegacion(); RegistroCampo._detener(); });
beforeEach(() => {
  jest.spyOn(AudioFeedbackService, 'speak').mockImplementation(() => {});
  jest.spyOn(AudioFeedbackService, 'anunciar').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const nav = { navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn(), reset: jest.fn(), addListener: () => () => {}, canGoBack: () => true };
const conStore = (el) => <Provider store={store}>{el}</Provider>;
const puntos = [
  { id: 'a', nombre: 'Entrada', tipo: 'origen', x: 0, y: 0 },
  { id: 'b', nombre: 'Embarque Norte 1 (Línea A)', tipo: 'destino', x: 20, y: -10 },
];

const revisarTodo = async () => {
  const fondo = mockEsquema === 'dark' ? COLORS.backgroundDark : COLORS.background;
  const out = [];
  const caso = async (nombre, el, esperar) => {
    const s = render(el);
    if (esperar) await act(esperar);
    out.push(...auditarContraste(s, `${nombre} (${mockEsquema})`, fondo));
    s.unmount();
  };
  await caso('Historial', conStore(<HistoryScreen navigation={nav} />), () => new Promise((r) => setTimeout(r, 50)));
  await caso('Registros', <RegistrosScreen navigation={nav} />, () => new Promise((r) => setTimeout(r, 50)));
  await caso('Prueba interior', conStore(<PruebaInteriorScreen navigation={nav} />), () => new Promise((r) => setTimeout(r, 50)));
  await caso('Prueba Bluetooth', conStore(<BLETestScreen navigation={nav} />), () => new Promise((r) => setTimeout(r, 50)));
  await caso('Marcas', <MarcasDePrueba bottom={100} contexto={{ proxima: 'UNI', lat: -12 }} />);
  await caso('Cámara simulada', <CamaraSimuladaPanel bottom={100} puntos={puntos} objetivo={puntos[1]} />);
  await caso('Mini mapa', <MiniMapaInterior puntos={puntos} ancho={300} />);
  await caso('Mini mapa vacío', <MiniMapaInterior puntos={[]} ancho={300} />);
  for (const status of ['approaching', 'arrived']) {
    await caso(`Aviso ${status}`, <ArrivalAlert status={status} stationName="Central" distanceMeters={120} onDismiss={() => {}} />);
  }
  return out;
};

test('contraste ≥ 7:1 en pantallas del equipo y avisos, modo claro', async () => {
  mockEsquema = 'light';
  const malos = await revisarTodo();
  if (malos.length) console.log(malos.join('\n'));
  expect(malos).toEqual([]);
});

test('contraste ≥ 7:1 en pantallas del equipo y avisos, modo oscuro', async () => {
  mockEsquema = 'dark';
  const malos = await revisarTodo();
  if (malos.length) console.log(malos.join('\n'));
  expect(malos).toEqual([]);
});
