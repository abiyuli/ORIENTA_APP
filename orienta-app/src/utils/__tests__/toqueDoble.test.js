import { crearToqueDoble, fraseToque } from '../toqueDoble';

const preparar = (lector = false) => {
  let t = 0;
  const toque = crearToqueDoble({ ahora: () => t, lectorActivo: () => lector });
  const leidas = [];
  const elegidas = [];
  const tocar = (clave, en) => {
    t = en;
    return toque(clave, { leer: ({ primera }) => leidas.push([clave, primera]), elegir: () => elegidas.push(clave) });
  };
  return { tocar, leidas, elegidas };
};

test('un toque lee, dos toques seguidos eligen', () => {
  const { tocar, leidas, elegidas } = preparar();
  expect(tocar('uni', 0)).toBe('leer');
  expect(tocar('uni', 300)).toBe('elegir');
  expect(leidas).toEqual([['uni', true]]);
  expect(elegidas).toEqual(['uni']);
});

test('dos toques lentos o sobre estaciones distintas no eligen', () => {
  const { tocar, elegidas, leidas } = preparar();
  tocar('uni', 0);
  tocar('uni', 900);       // lento: vuelve a leer
  tocar('central', 1100);  // otra estación: lee
  expect(elegidas).toEqual([]);
  expect(leidas).toEqual([['uni', true], ['uni', false], ['central', false]]);
});

test('un tercer toque tras elegir vuelve a empezar', () => {
  const { tocar } = preparar();
  tocar('uni', 0);
  expect(tocar('uni', 200)).toBe('elegir');
  expect(tocar('uni', 350)).toBe('leer');
});

test('con TalkBack cada activación elige (TalkBack ya pide dos toques)', () => {
  const { tocar, elegidas, leidas } = preparar(true);
  tocar('uni', 0);
  expect(elegidas).toEqual(['uni']);
  expect(leidas).toEqual([]);
});

test('frase: la primera vez explica cómo elegir', () => {
  expect(fraseToque('UNI', true)).toBe('UNI. Toca dos veces para elegirla.');
  expect(fraseToque('UNI', false)).toBe('UNI');
});
