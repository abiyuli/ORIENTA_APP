import { crearComparadorGps, aLocal } from '../ComparadorGps';
import { crearFusionLetrero } from '../FusionLetrero';

const ANCLA = { latitude: -12.0235, longitude: -77.0480, accuracy: 5 };
// n metros hacia el sur del ancla
const alSur = (n, accuracy = 5) => ({ ...ANCLA, latitude: ANCLA.latitude - n / 111320, accuracy });

test('lat/lng → metros', () => {
  const l = aLocal({ lat: ANCLA.latitude, lng: ANCLA.longitude }, { lat: ANCLA.latitude - 20 / 111320, lng: ANCLA.longitude });
  expect(l.y).toBeCloseTo(-20, 0);
  expect(Math.abs(l.x)).toBeLessThan(0.1);
});

test('compara el AVANCE (no depende de cómo quedó girado el mapa)', () => {
  let t = 0;
  const c = crearComparadorGps({ ahora: () => t });
  expect(c.muestra(ANCLA, { x: 0, y: 0, posicionFijada: true }).anclado).toBe(true);
  t = 2000;
  // Mapa girado 90°: los pasos dicen "20 m al este", el GPS "20 m al sur": mismo avance.
  const r = c.muestra(alSur(20), { x: 20, y: 0, posicionFijada: true });
  expect(Math.abs(r.difAvanceM)).toBeLessThan(0.5);
  expect(r.dif2dM).toBeGreaterThan(25);
  expect(c.opina({ x: 21, y: 0 })).toBe('si');
  expect(c.opina({ x: 70, y: 0 })).toBe('no');
});

test('GPS malo (bajo techo) o sin posición: no opina', () => {
  let t = 0;
  const c = crearComparadorGps({ ahora: () => t });
  expect(c.muestra({ ...ANCLA, accuracy: 30 }, { x: 0, y: 0, posicionFijada: true })).toBeNull();
  expect(c.muestra(ANCLA, { x: 0, y: 0, posicionFijada: false })).toBeNull();
  expect(c.opina({ x: 0, y: 0 })).toBe('no_sabe');
  c.muestra(ANCLA, { x: 0, y: 0, posicionFijada: true });
  t = 2000; c.muestra(alSur(5), { x: 5, y: 0, posicionFijada: true });
  t = 20000; // lectura vieja
  expect(c.opina({ x: 5, y: 0 })).toBe('no_sabe');
});

test('hora ISO del store (useGPS) también vale', () => {
  const c = crearComparadorGps({ ahora: () => Date.now() });
  expect(c.muestra({ ...ANCLA, timestamp: new Date().toISOString() }, { x: 0, y: 0, posicionFijada: true })).not.toBeNull();
});

describe('fusión con segunda opinión del GPS', () => {
  const puntos = [
    { id: 'pa', nombre: 'Pasillo 9', tipo: 'referencia', x: 20, y: 0 },
    { id: 'n1', nombre: 'Embarque Norte 1 (Línea A), puerta 1', tipo: 'destino', x: 20, y: 2 },
  ];
  const m = { t: 'letrero', texto: 'EMBARQUE NORTE 1', confiable: true, tam: 0.3, punto: 'n1', nombre: 'Embarque Norte 1 (Línea A), puerta 1' };
  const pos = { x: 6, y: 0, posicionFijada: true }; // 14 m de salto (> D_MAX)
  test('salto grande con GPS de acuerdo: corrige a la primera', () => {
    const r = crearFusionLetrero().evaluar(m, { fase: 'estacion', puntos, posicion: pos, gps: () => 'si' });
    expect(r).toMatchObject({ accion: 'corregir', motivo: 'confirmado_gps', destinoId: 'pa' });
  });
  test('GPS en desacuerdo: no corrige', () => {
    const r = crearFusionLetrero().evaluar(m, { fase: 'estacion', puntos, posicion: pos, gps: () => 'no' });
    expect(r).toMatchObject({ accion: 'ignorar', motivo: 'gps_en_desacuerdo' });
  });
  test('GPS no sabe: como antes (espera 2.ª lectura)', () => {
    const r = crearFusionLetrero().evaluar(m, { fase: 'estacion', puntos, posicion: pos, gps: () => 'no_sabe' });
    expect(r.accion).toBe('esperar');
  });
});
