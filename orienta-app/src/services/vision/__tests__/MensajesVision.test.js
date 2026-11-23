import { parsearMensaje, interpretar, crearFiltroRepetidos, modoDeFase, MODOS, ordenModo, ordenObjetivo } from '../MensajesVision';

const decir = (texto) => interpretar(parsearMensaje(texto));

test('camino obstruido: crítico, con causas y vibración fuerte', () => {
  const a = decir('{"t":"camino","estado":"obstruido","causas":["persona","obstaculo"]}');
  expect(a).toEqual({ texto: 'Cuidado, camino obstruido al frente: persona y obstaculo. Detente.', critico: true, vibracion: 'heavy' });
  expect(decir('{"t":"camino","estado":"libre"}').texto).toBe('Camino libre.');
});

test('letrero con dirección, confiable o posible, y sin letrero', () => {
  expect(decir('{"t":"letrero","texto":"Estación Central","confiable":true,"dir":"izq"}').texto)
    .toBe('Letrero a tu izquierda: Estación Central.');
  expect(decir('{"t":"letrero","texto":"Salida Grau","confiable":false,"dir":"frente"}').texto)
    .toBe('Letrero al frente, parece decir: Salida Grau.');
  expect(decir('{"t":"letrero","texto":""}').texto).toBe('No veo ningún letrero.');
});

test('personal ATU y vía podotáctil', () => {
  expect(decir('{"t":"personal","dir":"der"}').texto).toBe('Personal de la ATU a tu derecha.');
  expect(decir('{"t":"personal","visible":false}').texto).toBe('No veo personal de la ATU cerca.');
  const p = decir('{"t":"podotactil","estado":"obstruido","dir":"frente"}');
  expect(p.texto).toBe('La vía podotáctil está obstruida al frente.');
  expect(p.critico).toBe(true);
});

test('lo que no es visión se ignora (latido, eco, JSON roto o desconocido)', () => {
  ['HB:3:ts=1', 'ORIENTA_READY:v1.0', 'ECHO:hola', '{roto', '{"t":"otro"}', '{"x":1}'].forEach((t) =>
    expect(decir(t)).toBeNull()
  );
});

test('no repite el mismo aviso seguido; los críticos antes', () => {
  let t = 0;
  const pasa = crearFiltroRepetidos({ ahora: () => t });
  const libre = decir('{"t":"camino","estado":"libre"}');
  const obst = decir('{"t":"camino","estado":"obstruido"}');
  expect(pasa(libre)).toBe(true);
  t = 5000;
  expect(pasa(libre)).toBe(false);
  expect(pasa(obst)).toBe(true);
  t = 9500;
  expect(pasa(obst)).toBe(true);
  t = 18000;
  expect(pasa(libre)).toBe(true);
});

test('fase del viaje -> modo del Pi y órdenes', () => {
  expect(modoDeFase('caminando')).toBe(MODOS.CAMINO);
  expect(modoDeFase('estacion')).toBe(MODOS.ESTACION);
  expect(modoDeFase('anden')).toBe(MODOS.ANDEN);
  expect(modoDeFase('bus')).toBe(MODOS.REPOSO);
  expect(modoDeFase('rara')).toBe(MODOS.CAMINO);
  expect(ordenModo(MODOS.ESTACION)).toBe('MODO:estacion');
  expect(ordenObjetivo('pt_64ba9932fc92')).toBe('OBJETIVO:pt_64ba9932fc92');
  expect(ordenObjetivo(null)).toBe('OBJETIVO:NINGUNO');
  expect(interpretar(parsearMensaje('{"t":"modo","modo":"estacion"}'))).toBeNull();
});
