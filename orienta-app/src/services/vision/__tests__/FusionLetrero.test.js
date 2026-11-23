import { crearFusionLetrero, puntoDelLetrero, FUSION } from '../FusionLetrero';
import mapa from '../../../data/aura/aura_mapas.json';

// Zona revisada de la UNI (la que usa la guía).
const ZONA = mapa.centros.find((c) => c.nombre === 'Estación UNI').zonas[0];
const P = ZONA.puntos;
const pt = (id) => P.find((p) => p.id === id);
const N1_P1 = pt('pt_grmw0xnh5q_44');
const N1_P3 = pt('pt_grmw0xnh5q_49');
const nodo = (puerta) => P.filter((p) => p.tipo === 'referencia').sort((a, b) => Math.hypot(a.x - puerta.x, a.y - puerta.y) - Math.hypot(b.x - puerta.x, b.y - puerta.y))[0];
const cerca = (p, dx = 3, dy = 0) => ({ x: p.x + dx, y: p.y + dy, posicionFijada: true });
const L = (extra = {}) => ({ t: 'letrero', texto: 'Embarque Norte 1', confiable: true, dir: 'frente', tam: 0.3,
  punto: 'pt_grmw0xnh5q_44', nombre: 'Embarque Norte 1 (Línea A), puerta 1', ...extra });

describe('a qué punto corresponde el letrero', () => {
  test('mismo texto en todas las puertas: se toma la del embarque más cercana', () => {
    const r = puntoDelLetrero(L(), P, cerca(N1_P3));
    expect(r.puerta.id).toBe(N1_P3.id);
    expect(r.destino.tipo).toBe('referencia');          // nodo del pasillo frente a la puerta
    expect(Math.hypot(r.destino.x - N1_P3.x, r.destino.y - N1_P3.y)).toBeLessThanOrEqual(FUSION.RADIO_NODO_M);
  });
  test('id del mapa viejo (zona de respaldo): se busca el mismo embarque en esta zona', () => {
    const r = puntoDelLetrero(L({ punto: 'pt_64ba9932fc92', nombre: 'Embarque Norte 1 (Línea A)' }), P, cerca(N1_P1));
    expect(r.puerta.id).toBe(N1_P1.id);
  });
});

describe('cuándo corrige la posición', () => {
  const ctx = (pos, fase = 'estacion') => ({ fase, puntos: P, posicion: pos });
  test('letrero cercano y salto pequeño: corrige al nodo del pasillo', () => {
    const f = crearFusionLetrero({ ahora: () => 1000 });
    // 1,5 m (no 5): con el largo real de la UNI (x0,55, 22/11/2026) la puerta vecina del
    // mismo embarque queda a pocos metros y a 5 m ya sería la más cercana.
    const r = f.evaluar(L(), ctx(cerca(nodo(N1_P1), 1.5, 0)));
    expect(r).toMatchObject({ accion: 'corregir', motivo: 'cerca', destinoId: nodo(N1_P1).id, puertaId: N1_P1.id });
  });
  test('no corrige fuera de la estación, sin confianza, sin punto, sin posición', () => {
    const f = crearFusionLetrero();
    const pos = cerca(N1_P1);
    expect(f.evaluar(L(), ctx(pos, 'caminando')).motivo).toBe('fuera_de_estacion');
    expect(f.evaluar(L({ confiable: false }), ctx(pos)).motivo).toBe('no_confiable');
    expect(f.evaluar(L({ punto: undefined }), ctx(pos)).motivo).toBe('sin_punto');
    expect(f.evaluar(L(), ctx({ x: 0, y: 0, posicionFijada: false })).motivo).toBe('sin_posicion');
  });
  test('letrero lejos (pequeño en la imagen) o Raspberry sin "tam": no corrige', () => {
    const f = crearFusionLetrero();
    expect(f.evaluar(L({ tam: 0.1 }), ctx(cerca(N1_P1))).motivo).toBe('letrero_lejos');
    expect(f.evaluar(L({ tam: undefined }), ctx(cerca(N1_P1))).motivo).toBe('sin_tam');
  });
  test('salto grande: espera otra lectura del mismo punto; salto imposible: nunca', () => {
    let t = 0;
    const f = crearFusionLetrero({ ahora: () => t });
    const lejos = cerca(nodo(N1_P1), 15, 0);
    expect(f.evaluar(L(), ctx(lejos))).toMatchObject({ accion: 'esperar', motivo: 'salto_grande' });
    t = 25000;
    expect(f.evaluar(L(), ctx(lejos))).toMatchObject({ accion: 'corregir', motivo: 'confirmado_2_lecturas' });
    expect(crearFusionLetrero().evaluar(L(), ctx(cerca(nodo(N1_P1), 60, 0))).motivo).toBe('salto_imposible');
  });
  test('no corrige dos veces seguidas al mismo punto, ni si ya estaba ahí', () => {
    let t = 0;
    const f = crearFusionLetrero({ ahora: () => t });
    const pos = cerca(nodo(N1_P1), 4, 0);
    expect(f.evaluar(L(), ctx(pos)).accion).toBe('corregir');
    t = 5000;
    expect(f.evaluar(L(), ctx(pos)).motivo).toBe('reciente');
    expect(crearFusionLetrero().evaluar(L(), ctx(cerca(nodo(N1_P1), 0.3, 0))).motivo).toBe('ya_estaba');
  });
});
