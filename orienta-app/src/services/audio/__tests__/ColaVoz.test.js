import { crearColaVoz, PRIORIDAD, CADUCA_INFO_MS } from '../ColaVoz';

// TTS falso: guarda lo que se dijo y permite "terminar" la frase actual.
const armar = () => {
  let reloj = 0;
  const dichos = [];
  const cortes = [];
  let fin = null;
  const cola = crearColaVoz({
    hablar: (texto, f) => { dichos.push(texto); fin = f; },
    parar: () => { cortes.push(dichos[dichos.length - 1]); const f = fin; fin = null; f?.(); },
    ahora: () => reloj,
    programar: () => 0,
    cancelar: () => {},
  });
  return {
    cola,
    dichos,
    cortes,
    terminar: () => { const f = fin; fin = null; f?.(); },
    avanzar: (ms) => { reloj += ms; },
  };
};

test('seguridad corta una indicación y la indicación se repite después', () => {
  const v = armar();
  v.cola.decir('Gira a la derecha.', { prioridad: PRIORIDAD.NAVEGACION });
  v.cola.decir('Cuidado, camino obstruido al frente. Detente.', { prioridad: PRIORIDAD.SEGURIDAD });
  expect(v.cortes).toEqual(['Gira a la derecha.']);
  v.terminar();
  expect(v.dichos).toEqual(['Gira a la derecha.', 'Cuidado, camino obstruido al frente. Detente.', 'Gira a la derecha.']);
});

test('navegación NO se corta por info ni por interfaz: esperan su turno', () => {
  const v = armar();
  v.cola.decir('Próxima parada: Canaval y Moreyra', { prioridad: PRIORIDAD.NAVEGACION });
  v.cola.decir('Personal de la ATU a tu derecha.', { prioridad: PRIORIDAD.INFO });
  v.cola.decir('Este letrero dice Embarque Sur 2. Tu embarque es Embarque Norte 1.', { prioridad: PRIORIDAD.NORMAL });
  expect(v.cortes).toEqual([]);
  v.terminar();
  expect(v.dichos[1]).toMatch(/^Este letrero/); // P2 antes que P3
  v.terminar();
  expect(v.dichos[2]).toMatch(/^Personal/);
});

test('info que espera más de 5 s se descarta', () => {
  const v = armar();
  v.cola.decir('Estoy calibrando.', { prioridad: PRIORIDAD.NAVEGACION });
  v.cola.decir('Letrero al frente: Salida.', { prioridad: PRIORIDAD.INFO });
  v.avanzar(CADUCA_INFO_MS + 1);
  v.terminar();
  expect(v.dichos).toEqual(['Estoy calibrando.']);
});

test('la interfaz se corta entre sí (gana la última), como antes', () => {
  const v = armar();
  v.cola.decir('Estación Central.');
  v.cola.decir('Estación UNI.');
  expect(v.cortes).toEqual(['Estación Central.']);
  expect(v.dichos).toEqual(['Estación Central.', 'Estación UNI.']);
});

test('una indicación nueva del mismo grupo reemplaza a la que esperaba', () => {
  const v = armar();
  v.cola.decir('¡Llegaste! Esta es tu parada.', { prioridad: PRIORIDAD.NAVEGACION });
  v.cola.decir('Gira a la izquierda.', { prioridad: PRIORIDAD.NAVEGACION, grupo: 'indicacion' });
  v.cola.decir('Sigue recto 10 metros.', { prioridad: PRIORIDAD.NAVEGACION, grupo: 'indicacion' });
  v.terminar();
  expect(v.dichos).toEqual(['¡Llegaste! Esta es tu parada.', 'Sigue recto 10 metros.']);
});

test('el mismo texto seguido se ignora; seguridad tiene ventana corta', () => {
  const v = armar();
  expect(v.cola.decir('Camino obstruido.', { prioridad: PRIORIDAD.SEGURIDAD })).toBe('ya');
  v.terminar();
  v.avanzar(1000);
  expect(v.cola.decir('Camino obstruido.', { prioridad: PRIORIDAD.SEGURIDAD })).toBe('repetido');
  v.avanzar(3000);
  expect(v.cola.decir('Camino obstruido.', { prioridad: PRIORIDAD.SEGURIDAD })).toBe('ya');
});

test('detener vacía todo', () => {
  const v = armar();
  v.cola.decir('Uno.', { prioridad: PRIORIDAD.NAVEGACION });
  v.cola.decir('Dos.', { prioridad: PRIORIDAD.NAVEGACION });
  v.cola.detener();
  v.terminar();
  expect(v.dichos).toEqual(['Uno.']);
});
