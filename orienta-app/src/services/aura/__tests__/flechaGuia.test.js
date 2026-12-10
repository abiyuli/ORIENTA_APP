import { calcularFlecha, normalizar, rumboEntre, siguientePunto, fraseGiro } from '../flechaGuia';

const ruta = {
  puntos: [
    { id: 'a', nombre: 'Entrada', x: 0, y: 0 },
    { id: 'p', nombre: 'Pasillo 1', x: 0, y: 10, interno: true },
    { id: 'b', nombre: 'Embarque Norte 1 (Línea A)', x: 2, y: 10 },
  ],
};
const interior = (extra) => ({ navegando: true, llegada: false, ruta, progresoM: 0, restanteM: 12, inercial: { x: 0, y: 0, rumbo: 0 }, ...extra });

test('ángulos y rumbos', () => {
  expect(normalizar(190)).toBe(-170);
  expect(normalizar(-190)).toBe(170);
  expect(rumboEntre(0, 0, 0, 5)).toBe(0);
  expect(rumboEntre(0, 0, 5, 0)).toBe(90);
  expect(rumboEntre(0, 0, -5, 0)).toBe(270);
});

test('de frente por el pasillo hacia el siguiente punto', () => {
  const f = calcularFlecha(interior());
  expect(f).toMatchObject({ giro: 0, fuente: 'ruta', texto: 'Sigue de frente', faltaM: 12 });
});

test('caminando al revés: media vuelta; mirando al este: a la izquierda', () => {
  expect(calcularFlecha(interior({ inercial: { x: 0, y: 0, rumbo: 180 } })).texto).toBe('Da media vuelta');
  expect(calcularFlecha(interior({ inercial: { x: 0, y: 0, rumbo: 90 } })).texto).toBe('Gira a la izquierda');
});

test('al final del pasillo apunta a la puerta (a la derecha) y la nombra', () => {
  const f = calcularFlecha(interior({ progresoM: 9.5, xEnRuta: 0, yEnRuta: 9.5, inercial: { x: 0, y: 9.5, rumbo: 0 } }));
  expect(f.giro).toBeGreaterThan(60);
  expect(f.texto).toBe('Gira a la derecha');
  expect(f.hacia).toBe('Embarque Norte 1 (Línea A)');
});

test('con guía por campo usa el rumbo sugerido', () => {
  const f = calcularFlecha(interior({ rumboSugerido: 30 }));
  expect(f).toMatchObject({ fuente: 'campo', texto: 'Gira un poco a la derecha' });
});

test('sin guía, al llegar o sin rumbo: nada', () => {
  expect(calcularFlecha(null)).toBeNull();
  expect(calcularFlecha(interior({ navegando: false }))).toBeNull();
  expect(calcularFlecha(interior({ llegada: true }))).toBeNull();
  expect(calcularFlecha(interior({ inercial: { x: 0, y: 0 } }))).toBeNull();
});

test('siguiente punto y frases', () => {
  expect(siguientePunto(ruta, 0).punto.id).toBe('p');
  expect(siguientePunto(ruta, 9).punto.id).toBe('b');
  expect(siguientePunto(ruta, 50).punto.id).toBe('b');
  expect(fraseGiro(-45)).toBe('Gira un poco a la izquierda');
});
