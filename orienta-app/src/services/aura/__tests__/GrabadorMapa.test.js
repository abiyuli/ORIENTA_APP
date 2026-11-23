import {
  TIPO, nuevaGrabacion, agregarPunto, deshacer, nombreSugerido, avisoNombre, aZona, combinarMapa, resumen,
} from '../GrabadorMapa';

const ahora = new Date('2026-11-04T15:00:00Z');
const grabar = (pasos) =>
  pasos.reduce((g, [tipo, nombre, x, y]) => agregarPunto(g, { tipo, nombre, x, y, ahora }).g, nuevaGrabacion({ ahora }));

// Recorrido típico: entrada → pasillo → 2 embarques → pasillo → 2 embarques.
const RECORRIDO = [
  [TIPO.PASILLO, 'Entrada de la estación', 0, 0],
  [TIPO.PASILLO, 'Pasillo 1', 0, 10],
  [TIPO.EMBARQUE, 'Embarque Norte 3 (Líneas 5, 8)', -3, 10],
  [TIPO.EMBARQUE, 'Embarque Sur 1 (Línea A)', 3, 10],
  [TIPO.PASILLO, 'Pasillo 2', 0, 25],
  [TIPO.EMBARQUE, 'Embarque Norte 2 (Línea B)', -3, 25],
];

test('espina con ramas: los embarques se unen solo a su pasillo', () => {
  const g = grabar(RECORRIDO);
  const nombre = (id) => g.puntos.find((p) => p.id === id).nombre;
  const pares = g.conexiones.map((c) => `${nombre(c.puntoAId)} → ${nombre(c.puntoBId)}`);
  expect(pares).toEqual([
    'Entrada de la estación → Pasillo 1',
    'Pasillo 1 → Embarque Norte 3 (Líneas 5, 8)',
    'Pasillo 1 → Embarque Sur 1 (Línea A)',
    'Pasillo 1 → Pasillo 2',
    'Pasillo 2 → Embarque Norte 2 (Línea B)',
  ]);
  expect(g.puntos.map((p) => p.tipo)).toEqual(['origen', 'referencia', 'destino', 'destino', 'referencia', 'destino']);
  expect(g.conexiones[0].distancia).toBe(10);
  expect(resumen(g)).toEqual({ total: 6, embarques: 3, pasillos: 2 });
});

test('deshacer quita el punto, su conexión y restaura el pasillo', () => {
  const g = grabar(RECORRIDO.slice(0, 5)); // hasta Pasillo 2
  const { g: g2, quitado } = deshacer(g);
  expect(quitado.nombre).toBe('Pasillo 2');
  expect(g2.conexiones).toHaveLength(3);
  // El siguiente embarque se vuelve a unir a Pasillo 1.
  const { unidoA } = agregarPunto(g2, { tipo: TIPO.EMBARQUE, nombre: 'Embarque Sur 2 (Línea B)', x: 3, y: 12, ahora });
  expect(unidoA).toBe('Pasillo 1');
});

test('control: mide el desvío y no entra al mapa', () => {
  const g = grabar(RECORRIDO);
  const r = agregarPunto(g, { tipo: TIPO.CONTROL, x: 1.2, y: -1.6, ahora });
  expect(r.derivaM).toBe(2);
  expect(r.g.puntos).toHaveLength(6);
  expect(aZona(r.g).puntos.some((p) => p.nombre === 'Control')).toBe(false);
});

test('nombres: sugerencias y aviso si el embarque no sirve para la app/OCR', () => {
  const g = grabar(RECORRIDO.slice(0, 2));
  expect(nombreSugerido(g, TIPO.PASILLO)).toBe('Pasillo 2');
  expect(avisoNombre(TIPO.EMBARQUE, 'Embarque Norte 1 (Línea A)')).toBeNull();
  expect(avisoNombre(TIPO.EMBARQUE, 'Embarque Norte (Línea A)')).toMatch(/Norte o Sur/);
  expect(avisoNombre(TIPO.EMBARQUE, 'Embarque Sur 2')).toMatch(/paréntesis/);
  expect(avisoNombre(TIPO.PASILLO, 'Torniquetes')).toBeNull();
});

test('sin posición no guarda', () => {
  expect(() => agregarPunto(nuevaGrabacion(), { tipo: TIPO.PASILLO, nombre: 'x', x: NaN, y: 0 })).toThrow();
});

test('el mapa combinado pone la zona grabada primero en su estación', () => {
  const base = { centros: [{ id: 'ct_uni', nombre: 'UNI', zonas: [{ id: 'zn_vieja', puntos: [] }] }, { id: 'ct_c', zonas: [] }] };
  const zona = aZona(grabar(RECORRIDO), { nombre: 'UNI v2' });
  const m = combinarMapa(base, { centroId: 'ct_uni', zona });
  expect(m.centros[0].zonas.map((z) => z.id)).toEqual([zona.id, 'zn_vieja']);
  expect(m.centros[1]).toBe(base.centros[1]);
  expect(combinarMapa(base, null)).toBe(base);
});

test('si el mapa base ya trae la versión revisada de la grabación, gana la revisada', () => {
  const zona = { id: 'zn_grabc', nombre: 'grabada cruda', puntos: [], conexiones: [] };
  const base = { centros: [{ id: 'ct_uni', zonas: [{ id: 'zn_grabc_rev', basadoEn: 'zn_grabc', puntos: [] }, { id: 'zn_vieja' }] }] };
  expect(combinarMapa(base, { centroId: 'ct_uni', zona })).toBe(base);
  // otra grabación (todavía sin revisar) sí va primero
  const otra = { ...zona, id: 'zn_grxyz' };
  expect(combinarMapa(base, { centroId: 'ct_uni', zona: otra }).centros[0].zonas[0].id).toBe('zn_grxyz');
});

test('avisa si el pasillo quedó encima del embarque (vuelta no contada)', () => {
  let g = grabar([[TIPO.PASILLO, 'Entrada de la estación', 0, 0], [TIPO.PASILLO, 'Pasillo 1', 0, 10], [TIPO.EMBARQUE, 'Embarque Norte 1 (Línea A)', -2, 10]]);
  const perdida = agregarPunto(g, { tipo: TIPO.PASILLO, nombre: 'Pasillo 2', x: -2, y: 10.1, ahora });
  expect(perdida.vueltaPerdida).toBe(true);
  const bien = agregarPunto(g, { tipo: TIPO.PASILLO, nombre: 'Pasillo 2', x: 0, y: 10, ahora });
  expect(bien.vueltaPerdida).toBe(false);
  g = bien.g;
  expect(agregarPunto(g, { tipo: TIPO.PASILLO, nombre: 'Pasillo 3', x: 0, y: 10.1, ahora }).vueltaPerdida).toBe(false);
});
