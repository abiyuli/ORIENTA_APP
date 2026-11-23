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

describe('mapa revisado de la UNI (grabación del 3/11: espina + puertas)', () => {
  // El mapa real de la app tiene coordenadas exteriores: se usa el centro tal cual.
  const UNI_REAL = { id: 'x', name: 'Estación UNI' };
  const plan = (sentido, nombre) => planAnden(mapaReal(), UNI_REAL, sentido, ruta(nombre));
  const mapaReal = () => ({
    centros: mapa.centros.map((c) => ({ ...c, lat: c.geolocalizacion_outdoor?.lat, lng: c.geolocalizacion_outdoor?.lng })),
  });
  it('la zona revisada va primero, conectada desde la entrada, y basada en la grabación', () => {
    const z = mapa.centros.find((c) => c.nombre === 'Estación UNI').zonas[0];
    expect(z.basadoEn).toBe('zn_grmw0xnh5q');
    expect(z.origen.lat).not.toBeNull();
    expect(z.puntos.filter((p) => p.tipo === 'destino')).toHaveLength(13);
  });
  it('los nodos del pasillo nunca se eligen como andén', () => {
    for (const [s, r] of [['Sur a Norte', 'Regular A'], ['Norte a Sur', 'Expreso 13'], ['Sur a Norte', 'Superexpreso']]) {
      const p = plan(s, r);
      expect(p.anden.tipo).toBe('destino');
      expect(p.anden.nombre).toMatch(/^Embarque/);
    }
  });
  it('guía a la puerta 1 del embarque que corresponde', () => {
    expect(plan('Sur a Norte', 'Regular A').anden.nombre).toBe('Embarque Norte 1 (Línea A), puerta 1');
    expect(plan('Norte a Sur', 'Regular A').anden.nombre).toBe('Embarque Sur 1 (Línea A)');
    expect(plan('Norte a Sur', 'Expreso 9').anden.nombre).toBe('Embarque Sur 3 (5, 8, 9), puerta 1');
    expect(plan('Sur a Norte', 'Expreso 5').anden.nombre).toBe('Embarque Norte 3 (5, 8), puerta 1');
  });
});

describe('mapa de la Estación Central (Gustavo 21/11, revisado 22/11)', () => {
  const CENTRAL = { id: 'x', name: 'Estación Central' };
  const conGps = () => ({
    centros: mapa.centros.map((c) => ({ ...c, lat: c.geolocalizacion_outdoor?.lat, lng: c.geolocalizacion_outdoor?.lng })),
  });
  const plan = (sentido, nombre, m = conGps()) => planAnden(m, CENTRAL, sentido, ruta(nombre));
  it('10 embarques (5 norte, 5 sur) y 6 salidas, todo conectado', () => {
    const z = mapa.centros.find((c) => c.id === 'ct_de62856626b3').zonas[0];
    const emb = z.puntos.filter((p) => p.tipo === 'destino');
    expect(emb).toHaveLength(10);
    expect(emb.filter((p) => /norte/i.test(p.nombre))).toHaveLength(5);
    expect(z.puntos.filter((p) => /^Salida/.test(p.nombre))).toHaveLength(6);
    expect(z.conexiones.length).toBeGreaterThanOrEqual(z.puntos.length - 1);
  });
  it('GPS en el Paseo de los Héroes Navales (antes estaba ~460 m corrido)', () => {
    const c = mapa.centros.find((x) => x.id === 'ct_de62856626b3').geolocalizacion_outdoor;
    expect(c.lat).toBeCloseTo(-12.0579, 3);
    expect(c.lng).toBeCloseTo(-77.0359, 3);
  });
  it('guía al embarque de la línea y el sentido', () => {
    expect(plan('Sur a Norte', 'Regular C').anden.nombre).toBe('Embarque Norte 4 (Línea C)');
    expect(plan('Norte a Sur', 'Regular C').anden.nombre).toBe('Embarque Sur 8 (Línea C)');
    expect(plan('Sur a Norte', 'Regular A').anden.nombre).toBe('Embarque Norte 3 (Línea A)');
    expect(plan('Norte a Sur', 'Regular B').anden.nombre).toBe('Embarque Sur 10 (B, 6, 7, 8)');
    expect(plan('Sur a Norte', 'Expreso 9').anden.nombre).toBe('Embarque Norte 5 (8, 9)');
  });
  it('un mapa grabado con embarques sin nombre no le gana al mapa con nombres', () => {
    const m = conGps();
    const central = m.centros.find((c) => c.id === 'ct_de62856626b3');
    central.zonas = [{
      id: 'zn_grabado_sin_nombres',
      puntos: [
        { id: 'a', nombre: 'Entrada de la estación', tipo: 'origen', x: 0, y: 0 },
        { id: 'b', nombre: 'Embarque', tipo: 'destino', x: 30, y: 0 },
      ],
      conexiones: [{ id: 'c', puntoAId: 'a', puntoBId: 'b', distancia: 30 }],
    }, ...central.zonas];
    const p = plan('Sur a Norte', 'Regular C', m);
    expect(p.zonaId).toBe('zn_central_rev');
    expect(p.anden.nombre).toBe('Embarque Norte 4 (Línea C)');
  });
});

describe('UNI a escala real (largo medido el 18/11/2026)', () => {
  it('es un solo pasillo: la entrada está en su línea y el embarque más lejano a ~82 m', () => {
    const z = mapa.centros.find((c) => c.id === 'ct_2e327e2c5709').zonas[0];
    const lejos = Math.max(...z.puntos.filter((p) => p.tipo === 'destino').map((p) => Math.hypot(p.x, p.y)));
    expect(lejos).toBeGreaterThan(75);
    expect(lejos).toBeLessThan(90);
    const pasillo = z.puntos.filter((p) => p.interno);
    const r = (p) => (Math.atan2(p.x, p.y) * 180) / Math.PI;
    for (const p of pasillo) expect(Math.abs(r(p) - r(pasillo[pasillo.length - 1]))).toBeLessThan(1);
  });
});
