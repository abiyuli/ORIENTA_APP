import { planAnden, lineasDeEmbarque, lineaDeRuta } from '../auraEstaciones';
import opciones from '../../../data/aura/mock_opciones.json';
import mapa from '../../../data/aura/aura_mapas.json';

const UNI = { id: 'parada_uni', name: 'Estación UNI' };
const ruta = (name) => ({ name });

describe('mapa limpio de la Estación UNI', () => {
  it('trae solo estaciones (sin las pruebas en casas) y la UNI con conexiones', () => {
    expect(mapa.centros.some((c) => /casa|cayetano|plaza san miguel/i.test(c.nombre))).toBe(false);
    const uni = mapa.centros.find((c) => c.nombre === 'Estación UNI');
    const z = uni.zonas[0];
    expect(z.conexiones.length).toBeGreaterThanOrEqual(z.puntos.length - 1);
    const ids = new Set(z.puntos.map((p) => p.id));
    for (const c of z.conexiones) {
      expect(ids.has(c.puntoAId) && ids.has(c.puntoBId)).toBe(true);
    }
  });
});

describe('lectura de nombres', () => {
  it('líneas de cada embarque', () => {
    expect(lineasDeEmbarque('Embarque sur 1 (Línea A)')).toEqual(['A']);
    expect(lineasDeEmbarque('Embarque norte 3 (línea 5 y 8)')).toEqual(['5', '8']);
    expect(lineasDeEmbarque('Embarque sur 3 (5 8 9)')).toEqual(['5', '8', '9']);
    expect(lineasDeEmbarque('Embarque Sur 2(Línea B)')).toEqual(['B']);
  });
  it('línea de la ruta elegida', () => {
    expect(lineaDeRuta(ruta('Regular A'))).toBe('A');
    expect(lineaDeRuta(ruta('Expreso 9'))).toBe('9');
    expect(lineaDeRuta(ruta('Expreso 13 + Expreso 1'))).toBe('13');
    expect(lineaDeRuta(ruta('Superexpreso'))).toBeNull();
  });
});

describe('a qué embarque guía', () => {
  const destino = (sentido, nombre) => planAnden(opciones, UNI, sentido, ruta(nombre))?.anden.nombre;
  it('Regular A hacia el sur → Embarque sur 1 (Línea A)', () => {
    expect(destino('Norte a Sur', 'Regular A')).toBe('Embarque sur 1 (Línea A)');
  });
  it('Regular A hacia el norte → Embarque Norte 1 (Línea A)', () => {
    expect(destino('Sur a Norte', 'Regular A')).toBe('Embarque Norte 1 (Línea A)');
  });
  it('Regular B hacia el norte → Embarque Norte 2 (Línea B)', () => {
    expect(destino('Sur a Norte', 'Regular B')).toBe('Embarque Norte 2 (Línea B)');
  });
  it('Expreso 9 hacia el sur → Embarque sur 3 (5 8 9)', () => {
    expect(destino('Norte a Sur', 'Expreso 9')).toBe('Embarque sur 3 (5 8 9)');
  });
  it('Expreso 5 hacia el norte → Embarque norte 3 (línea 5 y 8)', () => {
    expect(destino('Sur a Norte', 'Expreso 5')).toBe('Embarque norte 3 (línea 5 y 8)');
  });
  it('línea sin embarque grabado (Expreso 13) → al menos el del sentido correcto', () => {
    expect(destino('Norte a Sur', 'Expreso 13')).toMatch(/sur/i);
  });
  it('parte de la entrada de la estación', () => {
    const plan = planAnden(opciones, UNI, 'Norte a Sur', ruta('Regular A'));
    const entrada = opciones.centros.find((c) => c.id === plan.centroId).zonas[0].puntos.find((p) => p.id === plan.origenId);
    expect(entrada.tipo).toBe('origen');
  });
  it('otra estación sin mapa interior → no ofrece guía', () => {
    expect(planAnden(opciones, { id: 'parada_angamos', name: 'Angamos' }, 'Norte a Sur', ruta('Expreso 9'))).toBeNull();
    // Central sí está en el mapa, pero solo con su coordenada exterior (sin zonas)
    expect(planAnden(opciones, { id: 'parada_central', name: 'Estación Central' }, 'Norte a Sur', ruta('Regular A'))).toBeNull();
  });
});
