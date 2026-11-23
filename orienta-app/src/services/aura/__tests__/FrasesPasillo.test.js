import { fraseEvento, fraseIndicacion, fraseTarjeta, limpiarTexto, nombreDicho, ramalFinal, modoRuta, nombreParaPersona } from '../FrasesPasillo';

// Ruta típica de la UNI: entrada → pasillo (con curvitas del mapa grabado) → ramal a la puerta.
const ind = (orden, tipo, distanciaM, haciaNombre, texto) => ({ orden, tipo, distanciaM, haciaNombre, texto, giroGrados: 0 });
const RUTA = {
  destino: { id: 'd', nombre: 'Embarque Sur 3 (5, 8, 9), puerta 1' },
  distanciaTotalM: 31.6,
  indicaciones: [
    ind(0, 'INICIO', 14, 'Pasillo 3', 'Gira a tu derecha (a las 3) y camina 14 metros hasta Pasillo 3.'),
    ind(1, 'GIRO_LIGERO_IZQUIERDA', 15, 'Pasillo 6', 'Gira ligeramente a la izquierda (a las 11) y camina 15 metros hasta Pasillo 6.'),
    ind(2, 'GIRO_IZQUIERDA', 2.5, 'Embarque Sur 3 (5, 8, 9), puerta 1', 'Gira a la izquierda (a las 9) y camina 3 metros hasta Embarque Sur 3 (5, 8, 9), puerta 1.'),
    ind(3, 'LLEGADA', 0, 'Embarque Sur 3 (5, 8, 9), puerta 1', 'Has llegado a Embarque Sur 3 (5, 8, 9), puerta 1.'),
  ],
};

test('al empezar: de frente por el pasillo, sin brújula ni reloj, con el lado del embarque', () => {
  const f = fraseEvento({ evento: 'ruta_iniciada', ruta: RUTA, texto: RUTA.indicaciones[0].texto });
  expect(f).toBe('Camina de frente por el pasillo central. Tu embarque, Embarque Sur 3, puerta 1, está a unos 32 metros, a tu izquierda.');
  expect(f).not.toMatch(/a las|norte|sur\b.*hacia|Pasillo \d/);
});

test('curvitas del pasillo no se dicen; en la tarjeta: "Sigue de frente"', () => {
  expect(fraseEvento({ evento: 'aviso', indicacion: RUTA.indicaciones[1], texto: 'x' }, { ruta: RUTA })).toBeNull();
  expect(fraseIndicacion(RUTA.indicaciones[1], { ruta: RUTA, restanteM: 17.2, tarjeta: true })).toBe('Sigue de frente por el pasillo central. Faltan 17 metros.');
});

test('ramal final: "Tu embarque está a tu izquierda"', () => {
  expect(ramalFinal(RUTA).lado).toBe('izquierda');
  expect(fraseEvento({ evento: 'aviso', indicacion: RUTA.indicaciones[2] }, { ruta: RUTA }))
    .toBe('Tu embarque está a tu izquierda: Embarque Sur 3, puerta 1.');
  // Sin la ruta a mano: modo con reloj, pero igual reconoce el ramal.
  expect(fraseIndicacion({ ...RUTA.indicaciones[2], reloj: 9 })).toBe('Gira a tu izquierda (a las 9): ahí está tu embarque, Embarque Sur 3, puerta 1.');
});

test('UNI es modo pasillo', () => {
  expect(modoRuta(RUTA)).toBe('pasillo');
});

// Estación Central: giro grande y escalera → se mantiene el reloj.
const CENTRAL = {
  destino: { id: 'c', nombre: 'Embarque Norte (Línea A)' },
  distanciaTotalM: 60,
  indicaciones: [
    { ...ind(0, 'INICIO', 10, 'Pasillo 1', 'Camina de frente 10 metros hasta Pasillo 1.'), reloj: 12 },
    { ...ind(1, 'GIRO_DERECHA', 15, 'Escalera', 'Gira a la derecha (a las 3) y camina 15 metros hasta Escalera.'), reloj: 3, giroGrados: 90 },
    { ...ind(2, 'BAJAR', 6, 'Andén', 'Gira a la izquierda (a las 9) y baja un piso hasta Andén.'), reloj: 9 },
    { ...ind(3, 'MEDIA_VUELTA', 8, 'Pasillo 7', 'Da media vuelta y camina 8 metros hasta Pasillo 7.'), reloj: 6, giroGrados: 175 },
    { ...ind(4, 'GIRO_IZQUIERDA', 2, 'Embarque Norte (Línea A)', '…'), reloj: 9, giroGrados: -90 },
    ind(5, 'LLEGADA', 0, 'Embarque Norte (Línea A)', 'Has llegado a Embarque Norte (Línea A).'),
  ],
};

test('Central: modo giros, con reloj y sin nodos internos', () => {
  expect(modoRuta(CENTRAL)).toBe('giros');
  const f = (i) => fraseEvento({ evento: 'aviso', indicacion: CENTRAL.indicaciones[i] }, { ruta: CENTRAL });
  expect(fraseEvento({ evento: 'ruta_iniciada', ruta: CENTRAL, texto: 'x' })).toBe('Camina de frente 10 metros.');
  expect(f(1)).toBe('Gira a tu derecha (a las 3) y camina 15 metros hasta Escalera.');
  expect(f(2)).toBe('Gira a la izquierda (a las 9) y baja un piso hasta Andén.');
  expect(f(3)).toBe('Da media vuelta por tu derecha (giro a las 6) y camina 8 metros.');
  expect(f(4)).toBe('Gira a tu izquierda (a las 9): ahí está tu embarque, Embarque Norte.');
});

test('media vuelta lleva "(giro a las 6)" también en un pasillo', () => {
  const mv = { ...ind(1, 'MEDIA_VUELTA', 5, 'Pasillo 2', ''), giroGrados: -170 };
  expect(fraseIndicacion(mv, { ruta: RUTA })).toBe('Da media vuelta por tu izquierda (giro a las 6) y camina 5 metros.');
});

test('llegada, recalculada y textos sueltos', () => {
  expect(fraseEvento({ evento: 'llegada', destino: RUTA.destino, texto: 'Has llegado a …' })).toBe('Llegaste a Embarque Sur 3, puerta 1.');
  expect(fraseEvento({ evento: 'ruta_recalculada', ruta: RUTA, texto: 'Ruta recalculada. Gira…' }))
    .toBe('Ruta recalculada. Tu embarque, Embarque Sur 3, puerta 1, está a unos 32 metros, a tu izquierda.');
  expect(limpiarTexto('Sigue 12 metros hacia el noreste hasta Pasillo 5.')).toBe('Sigue 12 metros.');
  expect(limpiarTexto('Gira a la izquierda (a las 9) y sube un piso hasta Mezzanine.')).toBe('Gira a la izquierda y sube un piso hasta Mezzanine.');
  expect(fraseEvento({ evento: 'desvio', texto: 'Te saliste de la ruta. Recalculando.' })).toBe('Te saliste de la ruta. Recalculando.');
  expect(nombreDicho('Embarque Norte 1 (Línea A), puerta 3')).toBe('Embarque Norte 1, puerta 3');
});

test('tarjeta: siempre muestra algo', () => {
  expect(fraseTarjeta({ siguienteIndicacion: RUTA.indicaciones[1], ruta: RUTA, restanteM: 9 }, { conFalta: false })).toBe('Sigue de frente por el pasillo central.');
  expect(fraseTarjeta({ siguienteIndicacion: RUTA.indicaciones[0], ruta: RUTA, restanteM: 20 })).toMatch(/a unos 20 metros/);
  expect(fraseTarjeta(null)).toBeNull();
});

test('"Estoy aquí": los nodos internos se dicen como el pasillo central', () => {
  const puntos = [
    { id: 'i', nombre: 'Inicio', tipo: 'referencia', interno: true },
    { id: 'p3', nombre: 'Pasillo 3', tipo: 'referencia', interno: true, frenteA: 's1' },
    { id: 's1', nombre: 'Embarque Sur 1 (Línea A)', tipo: 'destino' },
  ];
  expect(nombreParaPersona({ id: 'p3', nombre: 'Pasillo 3' }, puntos)).toBe('el pasillo central, frente a Embarque Sur 1');
  expect(nombreParaPersona({ id: 'i', nombre: 'Inicio' }, puntos)).toBe('el inicio del pasillo central');
  expect(nombreParaPersona({ id: 'x', nombre: 'Pasillo 8' })).toBe('el pasillo central');
  expect(nombreParaPersona({ id: 's1', nombre: 'Embarque Sur 1 (Línea A)' }, puntos)).toBe('Embarque Sur 1');
});
