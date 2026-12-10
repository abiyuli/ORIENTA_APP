// Cámara simulada: mensajes con el formato del Pi para probar la guía sin el Raspberry.
jest.mock('../../registro/RegistroCampo', () => ({ __esModule: true, default: { anotar: jest.fn() } }));
jest.mock('../../bluetooth/BLETestService', () => ({ __esModule: true, default: {} }));

import {
  tamParaDistancia,
  textoLetrero,
  rutasDelNombre,
  coincideConObjetivo,
  letreroSimulado,
  candidatosLetrero,
  obstaculoSimulado,
  podotactilSimulado,
} from '../CamaraSimulada';
import { distanciaPorTam, distanciaLetreroM, calibrarCamara } from '../distanciaLetrero';
import { FUSION } from '../FusionLetrero';
import { crearVisionService, ESTADO_VISION } from '../VisionService';
import mapa from '../../../data/aura/aura_mapas.json';

const CENTRAL = mapa.centros.flatMap((c) => c.zonas).find((z) => z.id === 'zn_central_rev');
const punto = (id) => CENTRAL.puntos.find((p) => p.id === id);

describe('mensajes simulados', () => {
  test('el tam simulado devuelve la misma distancia con el modelo de la app', () => {
    for (const d of [2, 4, 6]) expect(distanciaPorTam(tamParaDistancia(d))).toBeCloseTo(d, 1);
  });

  test('a 2 m el letrero está "cerca" para la fusión; a 4 y 6 m no', () => {
    expect(tamParaDistancia(2)).toBeGreaterThanOrEqual(FUSION.TAM_CERCA);
    expect(tamParaDistancia(4)).toBeLessThan(FUSION.TAM_CERCA);
    expect(tamParaDistancia(6)).toBeLessThan(FUSION.TAM_CERCA);
  });

  test('texto y rutas como los diría el letrero', () => {
    expect(textoLetrero('Embarque Norte 2 (B, D, 11)')).toBe('Embarque Norte 2');
    expect(textoLetrero('Embarque Norte 1 (Línea A), puerta 1')).toBe('Embarque Norte 1');
    expect(rutasDelNombre('Embarque Norte 2 (B, D, 11)')).toBe('B D 11');
    expect(rutasDelNombre('Embarque Norte 3 (Línea A)')).toBe('A');
    expect(rutasDelNombre('Embarque Sur 7')).toBeNull();
  });

  test('letrero simulado con el formato del Pi (contrato v2.2)', () => {
    const n3 = punto('pt_central_N3');
    const m = letreroSimulado({ punto: n3, distanciaM: 2, objetivo: n3, dir: 'izq' });
    expect(m).toMatchObject({ t: 'letrero', texto: 'Embarque Norte 3', confiable: true, dir: 'izq', punto: n3.id, nombre: n3.nombre, rutas: 'A', coincide: true, simulado: true });
    expect(distanciaLetreroM(m.tam)).toBeCloseTo(2, 1);
    expect(letreroSimulado({ punto: n3, objetivo: punto('pt_central_N2') }).coincide).toBe(false);
    expect(letreroSimulado({ punto: null })).toBeNull();
  });

  test('coincide por id o por embarque (todas las puertas del mismo embarque)', () => {
    expect(coincideConObjetivo({ id: 'a', nombre: 'Embarque Norte 1 (Línea A), puerta 2' }, { id: 'b', nombre: 'Embarque Norte 1 (Línea A), puerta 1' })).toBe(true);
    expect(coincideConObjetivo({ id: 'a', nombre: 'Embarque Sur 1' }, { id: 'b', nombre: 'Embarque Norte 1' })).toBe(false);
  });

  test('candidatos: sin nodos internos y los más cercanos primero', () => {
    const n3 = punto('pt_central_N3');
    const c = candidatosLetrero(CENTRAL.puntos, { x: n3.x, y: n3.y + 3, posicionFijada: true }, 4);
    expect(c[0].id).toBe('pt_central_N3');
    expect(c.every((p) => !p.interno)).toBe(true);
    expect(c).toHaveLength(4);
    expect(candidatosLetrero(null)).toEqual([]);
  });

  test('avisos de camino y podotáctil', () => {
    expect(obstaculoSimulado()).toMatchObject({ t: 'camino', estado: 'obstruido', causas: ['persona'] });
    expect(podotactilSimulado('libre')).toMatchObject({ t: 'podotactil', estado: 'libre' });
  });
});

describe('calibración de la cámara del pecho', () => {
  test('recupera la constante con mediciones a 2, 4 y 6 m', () => {
    const k = 0.7;
    const c = calibrarCamara([2, 4, 6].map((d) => ({ distanciaM: d, tam: k / d })));
    expect(c.constante).toBeCloseTo(k, 3);
    expect(c.errorM).toBeLessThan(0.01);
    expect(distanciaPorTam(0.175, { calibracion: c })).toBeCloseTo(4, 1);
  });
  test('pide al menos 2 mediciones', () => {
    expect(() => calibrarCamara([{ distanciaM: 2, tam: 0.3 }])).toThrow();
  });
});

describe('VisionService con la cámara simulada', () => {
  const bleFalso = () => ({
    scan: jest.fn(async () => { throw new Error('sin Pi'); }),
    connect: jest.fn(),
    send: jest.fn(async () => {}),
    disconnect: jest.fn(async () => {}),
  });
  const vaciar = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

  test('no busca el Pi, se declara conectada y entrega los mensajes simulados', async () => {
    const ble = bleFalso();
    const v = crearVisionService(ble);
    const recibidos = [];
    v.alMensaje((m) => recibidos.push(m));
    v.activarSimulacion();
    const soltar = v.usar();
    await vaciar();
    expect(ble.scan).not.toHaveBeenCalled();
    expect(v.estado()).toBe(ESTADO_VISION.CONECTADO);
    const m = letreroSimulado({ punto: punto('pt_central_N3'), distanciaM: 2 });
    expect(v.simular(m)).toBe(true);
    expect(recibidos).toEqual([m]);
    // Las órdenes no van al Bluetooth.
    v.fijarModo({ modo: 'estacion', objetivo: 'pt_central_N3' });
    expect(await v.enviar('LEER')).toBe(true);
    expect(ble.send).not.toHaveBeenCalled();
    soltar();
    expect(v.estado()).toBe(ESTADO_VISION.APAGADO);
  });

  test('sin activar, simular no hace nada; al desactivar vuelve a buscar el Pi', async () => {
    const ble = bleFalso();
    const v = crearVisionService(ble);
    v.usar();
    await vaciar();
    expect(v.simular(obstaculoSimulado())).toBe(false);
    v.activarSimulacion();
    expect(v.estado()).toBe(ESTADO_VISION.CONECTADO);
    ble.scan.mockClear();
    v.desactivarSimulacion();
    await vaciar();
    expect(ble.scan).toHaveBeenCalledTimes(1);
    expect(v.estado()).toBe(ESTADO_VISION.SIN_PI);
  });
});
