jest.mock('../../registro/RegistroCampo', () => ({ __esModule: true, default: { anotar: jest.fn() } }));
jest.mock('../../bluetooth/BLETestService', () => ({ __esModule: true, default: {} }));

import { crearVisionService, ESTADO_VISION, REINTENTO_MS, VIGIA_MS, KEEPALIVE_MS } from '../VisionService';

const bleFalso = ({ encuentra = true } = {}) => {
  const b = {
    encuentra,
    alMensaje: null,
    alCortar: null,
    enviados: [],
    scan: jest.fn(async () => { if (!b.encuentra) throw new Error('Tiempo agotado'); return { id: 'pi' }; }),
    connect: jest.fn(async (_d, onMsg, { onDesconexion }) => { b.alMensaje = onMsg; b.alCortar = onDesconexion; }),
    send: jest.fn(async (o) => { b.enviados.push(o); }),
    disconnect: jest.fn(async () => {}),
  };
  return b;
};
const vaciar = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('conecta, entrega los mensajes de visión y no los latidos', async () => {
  const ble = bleFalso();
  const v = crearVisionService(ble);
  const recibidos = [];
  v.alMensaje((m) => recibidos.push(m));
  const soltar = v.usar();
  await vaciar();
  expect(v.estado()).toBe(ESTADO_VISION.CONECTADO);
  ble.alMensaje({ text: 'HB:1:ts=1', direction: 'rx' });
  ble.alMensaje({ text: '{"t":"letrero","texto":"Embarque Norte 1","confiable":true}', direction: 'rx' });
  expect(recibidos).toEqual([{ t: 'letrero', texto: 'Embarque Norte 1', confiable: true }]);
  soltar();
  expect(v.estado()).toBe(ESTADO_VISION.APAGADO);
  expect(ble.disconnect).toHaveBeenCalled();
});

test('sin Pi: queda en "sin_pi" (sin avisar pérdida) y reintenta', async () => {
  const ble = bleFalso({ encuentra: false });
  const v = crearVisionService(ble);
  const estados = [];
  v.alCambiarEstado((e) => estados.push(e));
  v.usar();
  await vaciar();
  expect(v.estado()).toBe(ESTADO_VISION.SIN_PI);
  ble.encuentra = true;
  jest.advanceTimersByTime(REINTENTO_MS);
  await vaciar();
  expect(v.estado()).toBe(ESTADO_VISION.CONECTADO);
  expect(estados).not.toContain(ESTADO_VISION.PERDIDO);
});

test('se corta la conexión: "perdido" y vuelve a conectar', async () => {
  const ble = bleFalso();
  const v = crearVisionService(ble);
  v.usar();
  await vaciar();
  ble.alCortar();
  expect(v.estado()).toBe(ESTADO_VISION.PERDIDO);
  jest.advanceTimersByTime(REINTENTO_MS);
  await vaciar();
  expect(v.estado()).toBe(ESTADO_VISION.CONECTADO);
});

test('Pi mudo (sin latido) cuenta como perdido', async () => {
  const ble = bleFalso();
  const v = crearVisionService(ble);
  v.usar();
  await vaciar();
  jest.advanceTimersByTime(VIGIA_MS + 1);
  expect(v.estado()).toBe(ESTADO_VISION.PERDIDO);
});

test('órdenes solo con conexión', async () => {
  const ble = bleFalso({ encuentra: false });
  const v = crearVisionService(ble);
  v.usar();
  await vaciar();
  expect(await v.enviar('LEER')).toBe(false);
  ble.encuentra = true;
  jest.advanceTimersByTime(REINTENTO_MS);
  await vaciar();
  expect(await v.enviar('LEER')).toBe(true);
  expect(ble.enviados).toEqual(['LEER']);
});

describe('v2.0: la app le dice al Pi qué procesar', () => {
  test('al conectar manda objetivo y modo; los cambios se mandan al momento', async () => {
    const ble = bleFalso();
    const v = crearVisionService(ble);
    v.fijarModo({ modo: 'camino', objetivo: 'pt_64ba9932fc92' }); // antes de conectar: se guarda
    v.usar();
    await vaciar();
    expect(ble.enviados).toEqual(['OBJETIVO:pt_64ba9932fc92', 'MODO:camino']);
    v.fijarModo({ modo: 'estacion', objetivo: 'pt_64ba9932fc92' });
    await vaciar();
    expect(ble.enviados.slice(2)).toEqual(['MODO:estacion']); // el objetivo no se repite
    v.fijarModo({ modo: 'estacion', objetivo: 'pt_64ba9932fc92' }); // igual: no manda nada
    await vaciar();
    expect(ble.enviados).toHaveLength(3);
  });

  test('reenvía el modo cada KEEPALIVE_MS (el Pi pasa a reposo si deja de oírlo)', async () => {
    const ble = bleFalso();
    const v = crearVisionService(ble);
    v.fijarModo({ modo: 'estacion' });
    v.usar();
    await vaciar();
    ble.alMensaje({ text: 'HB:1:ts=1', direction: 'rx' }); // latido: mantiene viva la conexión
    jest.advanceTimersByTime(KEEPALIVE_MS);
    await vaciar();
    expect(ble.enviados.filter((o) => o === 'MODO:estacion').length).toBeGreaterThanOrEqual(2);
  });

  test('tras reconectar se repite todo (el Pi pudo reiniciarse)', async () => {
    const ble = bleFalso();
    const v = crearVisionService(ble);
    v.fijarModo({ modo: 'anden', objetivo: 'pt_x' });
    v.usar();
    await vaciar();
    ble.alCortar();
    ble.enviados.length = 0;
    jest.advanceTimersByTime(REINTENTO_MS);
    await vaciar();
    expect(ble.enviados).toEqual(['OBJETIVO:pt_x', 'MODO:anden']);
  });

  test('la confirmación del Pi no llega a quien escucha; se guarda', async () => {
    const ble = bleFalso();
    const v = crearVisionService(ble);
    const recibidos = [];
    v.alMensaje((m) => recibidos.push(m));
    v.usar();
    await vaciar();
    ble.alMensaje({ text: '{"t":"modo","modo":"camino","objetivo":""}', direction: 'rx' });
    expect(recibidos).toEqual([]);
    expect(v.modoPi()).toBe('camino');
  });

  test('al salir del viaje: MODO:reposo y luego desconecta', async () => {
    const ble = bleFalso();
    const v = crearVisionService(ble);
    v.fijarModo({ modo: 'camino' });
    const soltar = v.usar();
    await vaciar();
    soltar();
    await vaciar();
    expect(ble.enviados[ble.enviados.length - 1]).toBe('MODO:reposo');
    expect(ble.disconnect).toHaveBeenCalled();
    expect(v.estado()).toBe(ESTADO_VISION.APAGADO);
  });
});

test('el registro guarda el tipo de mensaje en "msj" (t es la hora)', async () => {
  const RegistroCampo = require('../../registro/RegistroCampo').default;
  const ble = bleFalso();
  const v = crearVisionService(ble);
  v.usar();
  await vaciar();
  RegistroCampo.anotar.mockClear();
  ble.alMensaje({ text: '{"t":"letrero","texto":"Embarque Norte 1","confiable":true}', direction: 'rx' });
  expect(RegistroCampo.anotar).toHaveBeenCalledWith('vision_rx', { msj: 'letrero', texto: 'Embarque Norte 1', confiable: true });
});
