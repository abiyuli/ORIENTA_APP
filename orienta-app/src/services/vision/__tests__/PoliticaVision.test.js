import { decidir, compararConAnden, compararLetrero, idEmbarque, RADIO_CONFIRMAR_M } from '../PoliticaVision';
import { PRIORIDAD } from '../../audio/ColaVoz';

const ANDEN = { id: 'pt_64ba9932fc92', nombre: 'Embarque Norte 1 (Línea A)' };
const letrero = (texto, extra = {}) => ({ t: 'letrero', texto, confiable: true, dir: 'izq', ...extra });

describe('comparar el letrero con el embarque de destino', () => {
  test('nombres del mapa de UNI', () => {
    expect(idEmbarque('Embarque sur 3 (5 8 9)')).toEqual({ sentido: 'sur', num: '3' });
    expect(idEmbarque('Embarque Sur 2(Línea B)')).toEqual({ sentido: 'sur', num: '2' });
    expect(idEmbarque('Salida Av. Túpac Amaru')).toEqual({ sentido: null, num: null });
  });
  test('coincide / otro / mismo sentido / sin relación', () => {
    expect(compararConAnden('EMBARQUE NORTE 1', ANDEN.nombre)).toBe('coincide');
    expect(compararConAnden('Embarque Sur 2', ANDEN.nombre)).toBe('otro_embarque');
    expect(compararConAnden('Embarque Norte 3', ANDEN.nombre)).toBe('otro_embarque');
    expect(compararConAnden('Embarques Norte', ANDEN.nombre)).toBe('mismo_sentido');
    expect(compararConAnden('Estación UNI', ANDEN.nombre)).toBe('sin_relacion');
  });
});

describe('letreros en la estación', () => {
  test('cerca del andén y confiable: confirma y corrige la posición', () => {
    const d = decidir(letrero('Embarque Norte 1'), { fase: 'estacion', anden: ANDEN, restanteM: RADIO_CONFIRMAR_M - 3 });
    expect(d).toMatchObject({ texto: 'Confirmado: estás en Embarque Norte 1.', prioridad: PRIORIDAD.NORMAL, confirmar: ANDEN.id });
  });
  test('lejos del andén: lo anuncia con dirección, sin corregir', () => {
    const d = decidir(letrero('Embarque Norte 1'), { fase: 'estacion', anden: ANDEN, restanteM: 30 });
    expect(d.texto).toBe('Veo el letrero de tu embarque a tu izquierda: Embarque Norte 1.');
    expect(d.confirmar).toBeUndefined();
  });
  test('no confiable: no corrige', () => {
    const d = decidir(letrero('Embarque Norte 1', { confiable: false }), { fase: 'anden', anden: ANDEN });
    expect(d.confirmar).toBeUndefined();
    expect(d.texto).toMatch(/Podría ser tu embarque/);
  });
  test('ya confirmado: no se repite', () => {
    expect(decidir(letrero('Embarque Norte 1'), { fase: 'anden', anden: ANDEN, yaConfirmado: true })).toBeNull();
  });
  test('otro embarque: avisa cuál es el tuyo', () => {
    expect(decidir(letrero('Embarque Sur 2'), { fase: 'estacion', anden: ANDEN }).texto)
      .toBe('Este letrero dice Embarque Sur 2. Tu embarque es Embarque Norte 1.');
  });
  test('letrero sin relación: informativo (P3)', () => {
    expect(decidir(letrero('Salida'), { fase: 'estacion', anden: ANDEN }).prioridad).toBe(PRIORIDAD.INFO);
  });
});

describe('seguridad y fases', () => {
  test('obstruido y podotáctil obstruida son P0', () => {
    expect(decidir({ t: 'camino', estado: 'obstruido', causas: ['persona'] }, { fase: 'caminando' }).prioridad).toBe(PRIORIDAD.SEGURIDAD);
    expect(decidir({ t: 'podotactil', estado: 'obstruido', dir: 'frente' }, { fase: 'estacion' }))
      .toMatchObject({ texto: 'La vía podotáctil está obstruida al frente.', prioridad: PRIORIDAD.SEGURIDAD });
  });
  test('camino libre: solo vibración', () => {
    expect(decidir({ t: 'camino', estado: 'libre' }, {})).toMatchObject({ texto: null, vibracion: 'light' });
  });
  test('en el bus la visión se calla, salvo lo pedido', () => {
    expect(decidir({ t: 'camino', estado: 'obstruido', causas: ['persona'] }, { fase: 'bus' })).toBeNull();
    expect(decidir(letrero('Javier Prado'), { fase: 'bus' })).toBeNull();
    expect(decidir(letrero('Javier Prado'), { fase: 'bus', pidio: true }).prioridad).toBe(PRIORIDAD.NORMAL);
  });
  test('podotáctil libre en el andén = borde', () => {
    expect(decidir({ t: 'podotactil', estado: 'libre', dir: 'frente' }, { fase: 'anden' }).texto)
      .toBe('Vía podotáctil al frente. Es el borde del andén.');
    expect(decidir({ t: 'podotactil', estado: 'libre', dir: 'frente' }, { fase: 'caminando' })).toBeNull();
  });
  test('personal ATU: ofrece ayuda tras un desvío; "no veo" solo si se pidió', () => {
    expect(decidir({ t: 'personal', dir: 'der' }, { necesitaAyuda: true }).texto).toBe('Hay personal de la ATU a tu derecha. Puedes pedirle ayuda.');
    expect(decidir({ t: 'personal', dir: 'der' }, {})).toBeNull(); // sin desvío ni pedido: se calla
    expect(decidir({ t: 'personal', dir: 'der' }, { pidio: true }).texto).toBe('Personal de la ATU a tu derecha.');
    expect(decidir({ t: 'personal', visible: false }, {})).toBeNull();
    expect(decidir({ t: 'letrero', texto: '' }, { pidio: true }).texto).toBe('No veo ningún letrero.');
  });
});

describe('v2.0: el Pi manda el id del punto del mapa', () => {
  const conPunto = (texto, punto, nombre, extra = {}) => letrero(texto, { punto, nombre, ...extra });
  test('compara por id aunque el texto leído sea más largo', () => {
    const m = conPunto('Embarque Norte 1 Hacia Lima', 'pt_64ba9932fc92', 'Embarque Norte 1 (Línea A)');
    expect(compararLetrero(m, ANDEN)).toBe('coincide');
    const d = decidir(m, { fase: 'estacion', anden: ANDEN, restanteM: 5 });
    expect(d).toMatchObject({ texto: 'Confirmado: estás en Embarque Norte 1.', confirmar: ANDEN.id });
  });
  test('otro embarque: dice el nombre corto del mapa', () => {
    const m = conPunto('Embarque Sur 3 Hacia Lima', 'pt_d6ecdd16c3d7', 'Embarque sur 3 (5 8 9)', { rutas: '5 8 9' });
    expect(compararLetrero(m, ANDEN)).toBe('otro_embarque');
    expect(decidir(m, { fase: 'estacion', anden: ANDEN }).texto)
      .toBe('Este letrero dice Embarque sur 3. Tu embarque es Embarque Norte 1.');
  });
  test('un punto que no es embarque no se compara', () => {
    expect(compararLetrero(conPunto('Puerta', 'pt_471b0562e634', 'Puerta'), ANDEN)).toBe('sin_relacion');
  });
  test('sin punto: compara el texto como antes', () => {
    expect(compararLetrero(letrero('Embarque Sur 2'), ANDEN)).toBe('otro_embarque');
    expect(compararLetrero(letrero('Embarque Norte 1'), null)).toBe('sin_relacion');
  });
});

describe('mapa con varias puertas por embarque', () => {
  const N1_P1 = { id: 'pt_grmw0xnh5q_44', nombre: 'Embarque Norte 1 (Línea A), puerta 1' };
  test('el letrero de la puerta 2 del mismo embarque confirma el andén', () => {
    const m = letrero('Embarque Norte 1', { punto: 'pt_grmw0xnh5q_46', nombre: 'Embarque Norte 1 (Línea A), puerta 2', coincide: true });
    expect(compararLetrero(m, N1_P1)).toBe('coincide');
    expect(decidir(m, { fase: 'anden', anden: N1_P1 })).toMatchObject({ texto: 'Confirmado: estás en Embarque Norte 1.', confirmar: N1_P1.id });
  });
  test('sin el campo coincide (Pi viejo) también vale por el nombre', () => {
    const m = letrero('Embarque Norte 1', { punto: 'pt_grmw0xnh5q_49', nombre: 'Embarque Norte 1 (Línea A), puerta 3' });
    expect(compararLetrero(m, N1_P1)).toBe('coincide');
  });
  test('otra puerta de OTRO embarque sigue siendo otro embarque', () => {
    const m = letrero('Embarque Sur 3', { punto: 'pt_grmw0xnh5q_57', nombre: 'Embarque Sur 3 (5, 8, 9), puerta 2' });
    expect(decidir(m, { fase: 'estacion', anden: N1_P1 }).texto).toBe('Este letrero dice Embarque Sur 3. Tu embarque es Embarque Norte 1.');
  });
});

describe('letrero con el nombre de la estación (nov/2026)', () => {
  const { decidir: d } = require('../PoliticaVision');
  const uni = { t: 'letrero', texto: 'ESTACION UNI', confiable: true, dir: 'frente' };
  test('la primera vez se dice; después solo se registra', () => {
    const dichas = new Set();
    const a = d(uni, { fase: 'estacion', anden: { id: 'x', nombre: 'Embarque Sur 1 (Línea A)' }, estacionesDichas: dichas });
    expect(a.texto).toMatch(/UNI/);
    dichas.add(a.estacion);
    const b = d({ ...uni, texto: 'UNI' }, { fase: 'anden', anden: { id: 'x', nombre: 'Embarque Sur 1 (Línea A)' }, estacionesDichas: dichas });
    expect(b.texto).toBeNull();
    expect(b.estacion).toBe(a.estacion);
  });
  test('si la persona lo pidió, se dice igual', () => {
    const r = d(uni, { fase: 'estacion', pidio: true, estacionesDichas: new Set(['x']) });
    expect(r.texto).toMatch(/UNI/);
  });
  test('"ESTACIÓN" suelta (prueba del 3/11) no se dice', () => {
    expect(d({ t: 'letrero', texto: 'Estación', confiable: true }, { fase: 'estacion' }).texto).toBeNull();
  });
  test('un embarque no es un nombre de estación', () => {
    const r = d({ t: 'letrero', texto: 'EMBARQUE SUR', confiable: true }, { fase: 'caminando' });
    expect(r.estacion).toBeUndefined();
  });
});
