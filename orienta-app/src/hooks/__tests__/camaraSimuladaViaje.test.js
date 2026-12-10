// De punta a punta sin el Raspberry: la cámara simulada entrega un letrero y la guía corrige
// la posición igual que con la cámara real (VisionService real + useVisionViaje real), con el
// mapa real de la Estación Central (zn_central_rev).
jest.mock('../../services/registro/RegistroCampo', () => ({ __esModule: true, default: { anotar: jest.fn() } }));
jest.mock('../../services/bluetooth/BLETestService', () => ({
  __esModule: true,
  default: { scan: async () => { throw new Error('sin Pi'); }, connect: async () => {}, send: async () => {}, disconnect: async () => {} },
}));
jest.mock('../../services/audio/AudioFeedbackService', () => ({
  AudioFeedbackService: { speak: jest.fn(), leerAhora: jest.fn() },
  PRIORIDAD: { SEGURIDAD: 0, NAVEGACION: 1, NORMAL: 2, INFO: 3 },
}));
jest.mock('../../services/haptics/HapticsService', () => ({ HapticsService: new Proxy({}, { get: () => jest.fn() }) }));

import { renderHook, act } from '@testing-library/react-native';
import { useVisionViaje } from '../useVisionViaje';
import VisionService from '../../services/vision/VisionService';
import { letreroSimulado, obstaculoSimulado } from '../../services/vision/CamaraSimulada';
import { AudioFeedbackService, PRIORIDAD } from '../../services/audio/AudioFeedbackService';
import mapa from '../../data/aura/aura_mapas.json';

const CENTRAL = mapa.centros.flatMap((c) => c.zonas).find((z) => z.id === 'zn_central_rev');
const punto = (id) => CENTRAL.puntos.find((p) => p.id === id);
const N3 = punto('pt_central_N3');
const N3_PASILLO = punto('pt_central_N3_p');
const N2 = punto('pt_central_N2');

const montar = () => {
  const corregirPosicion = jest.fn();
  const confirmarPosicion = jest.fn();
  const r = renderHook((p) => useVisionViaje(p), {
    initialProps: {
      fase: 'estacion', anden: N2, restanteM: 30, ultimoEventoAura: null, confirmarPosicion, corregirPosicion,
      puntosZona: CENTRAL.puntos,
      // 5 m antes del pasillo frente al Embarque Norte 3, por el andén norte.
      posicion: { x: N3_PASILLO.x, y: N3_PASILLO.y + 5, posicionFijada: true },
    },
  });
  return { ...r, corregirPosicion, confirmarPosicion };
};

beforeEach(() => VisionService.activarSimulacion());
afterEach(() => VisionService.desactivarSimulacion());

test('letrero simulado a 2 m de otro embarque: corrige la posición en silencio', () => {
  const { corregirPosicion, confirmarPosicion, unmount } = montar();
  expect(VisionService.estado()).toBe('conectado');
  const m = letreroSimulado({ punto: N3, distanciaM: 2, objetivo: N2 });
  act(() => { VisionService.simular(m); });
  expect(corregirPosicion).toHaveBeenCalledWith(N3_PASILLO.id, m.tam);
  expect(confirmarPosicion).not.toHaveBeenCalled();
  unmount();
});

test('letrero simulado a 6 m: no corrige (lejos), como con la cámara real', () => {
  const { corregirPosicion, unmount } = montar();
  act(() => { VisionService.simular(letreroSimulado({ punto: N3, distanciaM: 6, objetivo: N2 })); });
  expect(corregirPosicion).not.toHaveBeenCalled();
  unmount();
});

test('obstáculo simulado: aviso de seguridad', () => {
  const { unmount } = montar();
  AudioFeedbackService.speak.mockClear();
  act(() => { VisionService.simular(obstaculoSimulado('persona')); });
  expect(AudioFeedbackService.speak).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ prioridad: PRIORIDAD.SEGURIDAD }));
  unmount();
});
