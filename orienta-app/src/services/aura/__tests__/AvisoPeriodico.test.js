import { crearContador, conviene, fraseDondeEstas, fraseAviso } from '../AvisoPeriodico';

const base = (x, y, extra = {}) => ({
  navegando: true, llegada: false, zonaId: 'z', confianza: 'EN_RUTA', restanteM: 40,
  ruta: { centroId: 'c', zonaId: 'z', destino: { id: 'd', nombre: 'Embarque Norte 2 (Línea B)' } },
  inercial: { x, y, nivel: 0 }, ...extra,
});

test('avisa al cumplir 15 m caminados, y vuelve a contar', () => {
  const c = crearContador(15);
  const avisos = [];
  for (let y = 0; y <= 31; y += 0.7) avisos.push(c.actualizar(base(0, y)));
  expect(avisos.filter(Boolean)).toHaveLength(2);
  const primero = avisos.indexOf(true);
  expect(primero * 0.7).toBeGreaterThanOrEqual(15);
  expect(primero * 0.7).toBeLessThan(16);
});

test('una corrección de posición (salto grande) no cuenta como metros', () => {
  const c = crearContador(15);
  c.actualizar(base(0, 0));
  expect(c.actualizar(base(0, 20))).toBe(false);
  expect(c.metros).toBe(0);
});

test('nueva ruta o fin de la guía: empieza de cero', () => {
  const c = crearContador(15);
  for (let y = 0; y <= 10; y += 1) c.actualizar(base(0, y));
  expect(c.metros).toBeCloseTo(10);
  c.actualizar(base(0, 11, { ruta: { centroId: 'c', zonaId: 'z', destino: { id: 'otro' } } }));
  expect(c.metros).toBe(0);
  expect(c.actualizar({ navegando: false })).toBe(false);
});

test('no avisa cerca del destino, al llegar ni ya desviado', () => {
  expect(conviene(base(0, 0))).toBe(true);
  expect(conviene(base(0, 0, { restanteM: 6 }))).toBe(false);
  expect(conviene(base(0, 0, { llegada: true }))).toBe(false);
  expect(conviene(base(0, 0, { confianza: 'DESVIADO' }))).toBe(false);
});

test('dónde estás: frente a un lugar conocido, en el pasillo o a unos metros', () => {
  const puntos = [
    { id: 'p3', nombre: 'Pasillo 3', interno: true, frenteA: 's1' },
    { id: 's1', nombre: 'Embarque Sur 1 (Línea A)' },
  ];
  expect(fraseDondeEstas({ puntoCercano: { id: 's1', nombre: 'Embarque Sur 1 (Línea A)', distanciaM: 1 } }, puntos)).toBe('Estás frente a Embarque Sur 1.');
  expect(fraseDondeEstas({ puntoCercano: { id: 'p3', nombre: 'Pasillo 3', distanciaM: 0.5 } }, puntos)).toBe('Estás en el pasillo central, frente a Embarque Sur 1.');
  expect(fraseDondeEstas({ puntoCercano: { id: 'p3', nombre: 'Pasillo 3', distanciaM: 6.2 } }, puntos)).toBe('Estás a unos 6 metros del pasillo central, frente a Embarque Sur 1.');
  expect(fraseDondeEstas({ puntoCercano: null })).toBeNull();
});

test('aviso completo: dónde estás + hacia dónde seguir con la ruta recalculada', () => {
  const ruta = {
    destino: { nombre: 'Embarque Norte 2 (Línea B)' }, distanciaTotalM: 12.4,
    indicaciones: [
      { orden: 0, tipo: 'INICIO', distanciaM: 11, texto: 'Inicio' },
      { orden: 1, tipo: 'GIRO_IZQUIERDA', distanciaM: 1.2, haciaNombre: 'Embarque Norte 2 (Línea B)', texto: 'x' },
      { orden: 2, tipo: 'LLEGADA', distanciaM: 0, texto: 'Llegaste' },
    ],
  };
  const f = fraseAviso({ puntoCercano: { id: 's1', nombre: 'Embarque Sur 1 (Línea A)', distanciaM: 1 } }, ruta);
  expect(f).toBe('Estás frente a Embarque Sur 1. Camina de frente por el pasillo central. Tu embarque, Embarque Norte 2, está a unos 12 metros, a tu izquierda.');
});
