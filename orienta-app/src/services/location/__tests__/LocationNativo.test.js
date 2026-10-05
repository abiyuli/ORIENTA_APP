jest.mock('expo-file-system', () => ({}));
jest.mock('../../../config/appConfig', () => ({ ...jest.requireActual('../../../config/appConfig'), FEATURES: { gpsSimulado: false, registroCampo: true } }));
jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
  Accuracy: { High: 4 },
}));
const mockQuitar = jest.fn();
let mockInicio = true;
let mockCb = null;
jest.mock('../../aura/AuraService', () => ({
  __esModule: true,
  default: {
    tieneGpsNativo: true,
    suscribirUbicacion: jest.fn((cb) => { mockCb = cb; return { quitar: mockQuitar, inicio: Promise.resolve(mockInicio) }; }),
  },
}));
import * as Location from 'expo-location';
import LocationService, { GPS_SIMULADO } from '../LocationService';
import RegistroCampo from '../../registro/RegistroCampo';

afterAll(() => RegistroCampo._detener());
const tick = () => new Promise((r) => setTimeout(r, 0));

test('usa el GPS nativo (sigue con pantalla apagada) y no expo-location', async () => {
  expect(GPS_SIMULADO).toBe(false);
  const ok = jest.fn();
  const quitar = LocationService.watchPosition(ok, jest.fn());
  await tick(); await tick();
  mockCb({ latitude: -12.02, longitude: -77.04, accuracy: 6 });
  expect(ok).toHaveBeenCalledWith(expect.objectContaining({ latitude: -12.02 }));
  expect(Location.watchPositionAsync).not.toHaveBeenCalled();
  quitar();
  expect(mockQuitar).toHaveBeenCalled();
});

test('si el GPS nativo no arranca, cae a expo-location', async () => {
  mockInicio = false;
  LocationService.watchPosition(jest.fn(), jest.fn());
  await tick(); await tick(); await tick();
  expect(Location.watchPositionAsync).toHaveBeenCalled();
});
