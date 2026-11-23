// El letrero que llega del Raspberry termina corrigiendo la posición (FusionLetrero) sin hablar de más.
const oyentes = { msg: null, estado: null };
jest.mock('../../services/vision/VisionService', () => ({
  __esModule: true,
  ESTADO_VISION: { APAGADO: 'apagado', CONECTADO: 'conectado', PERDIDO: 'perdido' },
  default: {
    estado: () => 'conectado',
    usar: () => () => {},
    fijarModo: jest.fn(),
    enviar: jest.fn(async () => true),
    alMensaje: (cb) => { oyentes.msg = cb; return () => {}; },
    alCambiarEstado: (cb) => { oyentes.estado = cb; return () => {}; },
  },
}));
jest.mock('../../services/audio/AudioFeedbackService', () => ({
  AudioFeedbackService: { speak: jest.fn(), leerAhora: jest.fn() },
  PRIORIDAD: { SEGURIDAD: 0, NAVEGACION: 1, NORMAL: 2, INFO: 3 },
}));
jest.mock('../../services/haptics/HapticsService', () => ({ HapticsService: new Proxy({}, { get: () => jest.fn() }) }));

import { renderHook, act } from '@testing-library/react-native';
import { useVisionViaje } from '../useVisionViaje';
import mapa from '../../data/aura/aura_mapas.json';

const ZONA = mapa.centros.find((c) => c.nombre === 'Estación UNI').zonas[0];
const N1_P1 = ZONA.puntos.find((p) => p.id === 'pt_grmw0xnh5q_44');
const N2 = ZONA.puntos.find((p) => p.id === 'pt_grmw0xnh5q_23');
const nodoDe = (puerta) => ZONA.puntos.filter((p) => p.tipo === 'referencia')
  .sort((a, b) => Math.hypot(a.x - puerta.x, a.y - puerta.y) - Math.hypot(b.x - puerta.x, b.y - puerta.y))[0];

const montar = (extra = {}) => {
  const confirmarPosicion = jest.fn();
  const corregirPosicion = jest.fn();
  const props = { fase: 'estacion', anden: N1_P1, restanteM: 40, ultimoEventoAura: null, confirmarPosicion, corregirPosicion,
    // 1,5 m del nodo (no 3): con el largo real de la UNI (x0,55, 22/11/2026) la puerta vecina
    // del mismo embarque queda a pocos metros.
    puntosZona: ZONA.puntos, posicion: { x: nodoDe(N2).x + 1.5, y: nodoDe(N2).y, posicionFijada: true }, ...extra };
  renderHook((p) => useVisionViaje(p), { initialProps: props });
  return { confirmarPosicion, corregirPosicion };
};

test('letrero de OTRO embarque, cercano: corrige la posición en silencio', () => {
  const { corregirPosicion, confirmarPosicion } = montar();
  act(() => oyentes.msg({ t: 'letrero', texto: 'Embarque Norte 2', confiable: true, dir: 'izq', tam: 0.3,
    punto: 'pt_grmw0xnh5q_23', nombre: 'Embarque Norte 2 (Línea B), puerta 1', coincide: false }));
  // Con el tamaño del letrero (tam), para estimar a cuántos metros está (distanciaLetrero).
  expect(corregirPosicion).toHaveBeenCalledWith(nodoDe(N2).id, 0.3);
  expect(confirmarPosicion).not.toHaveBeenCalled();
});

test('letrero lejano (pequeño): solo se dice, no corrige', () => {
  const { corregirPosicion } = montar();
  act(() => oyentes.msg({ t: 'letrero', texto: 'Embarque Norte 2', confiable: true, dir: 'izq', tam: 0.08,
    punto: 'pt_grmw0xnh5q_23', nombre: 'Embarque Norte 2 (Línea B), puerta 1' }));
  expect(corregirPosicion).not.toHaveBeenCalled();
});

test('letrero de TU embarque cerca del andén: lo confirma (una sola vez)', () => {
  const { confirmarPosicion, corregirPosicion } = montar({ restanteM: 5, posicion: { x: N1_P1.x, y: N1_P1.y + 2, posicionFijada: true } });
  const m = { t: 'letrero', texto: 'Embarque Norte 1', confiable: true, dir: 'frente', tam: 0.3,
    punto: 'pt_grmw0xnh5q_44', nombre: 'Embarque Norte 1 (Línea A), puerta 1', coincide: true };
  act(() => oyentes.msg(m));
  expect(confirmarPosicion).toHaveBeenCalledWith(N1_P1.id);
  expect(corregirPosicion).not.toHaveBeenCalled();
});

test('en el bus la cámara sigue activa mientras reposoEnBus = false', () => {
  const { faseCamara } = require('../useVisionViaje');
  expect(faseCamara('bus', false)).toBe('caminando');
  expect(faseCamara('bus', true)).toBe('bus');
  expect(faseCamara('estacion', false)).toBe('estacion');
});
