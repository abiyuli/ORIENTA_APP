import {
  normalizar,
  buscarEstaciones,
  lineasEnEstacion,
  sugerirRutas,
  enServicio,
  diasDeClave,
  tramosHorarios,
  LINEAS,
  ESTACIONES,
  estacionPorNombre,
  fraseRuta,
} from '../RoutePlanner';

// Fechas locales de referencia (septiembre/octubre 2026)
const MARTES_07 = new Date(2026, 8, 29, 7, 0);
const MARTES_10 = new Date(2026, 8, 29, 10, 0);
const MARTES_18 = new Date(2026, 8, 29, 18, 0);
const SABADO_13 = new Date(2026, 9, 3, 13, 0);
const DOMINGO_07 = new Date(2026, 9, 4, 7, 0);
const id = (nombre) => estacionPorNombre(nombre).id;
const linea = (lid) => LINEAS.find((l) => l.id === lid);

describe('datos', () => {
  it('todas las paradas de todas las líneas existen', () => {
    for (const l of LINEAS) expect(l.paraderos.length).toBeGreaterThan(1);
    expect(ESTACIONES.length).toBe(44);
  });
  it('cada servicio con sentido va realmente en ese sentido (latitud)', () => {
    for (const l of LINEAS.filter((x) => !x.ambosSentidos)) {
      const lat = (i) => ESTACIONES.find((e) => e.id === l.paraderos[i]).lat;
      const baja = lat(l.paraderos.length - 1) < lat(0);
      expect([l.id, baja]).toEqual([l.id, l.sentido === 'Norte a Sur']);
    }
  });
});

describe('búsqueda de estaciones', () => {
  it('ignora tildes y mayúsculas', () => {
    expect(normalizar('Estación Pacífico')).toBe('estacion pacifico');
    expect(buscarEstaciones('pacif').map((e) => e.name)).toContain('Pacífico');
  });
  it('prioriza las que empiezan con lo escrito', () => {
    const r = buscarEstaciones('uni');
    expect(r[0].name).toBe('Estación UNI');
    expect(r.map((e) => e.name)).toContain('Universidad');
  });
  it('los nombres ya no llevan "Terminal", y los nombres antiguos se siguen encontrando', () => {
    expect(ESTACIONES.some((e) => /terminal/i.test(e.name))).toBe(false);
    expect(buscarEstaciones('chimpu')[0].name).toBe('Chimpu Ocllo');
    expect(estacionPorNombre('Naranjal').name).toBe('Naranjal');
    expect(estacionPorNombre('Matellini').name).toBe('Matellini');
  });
  it('sin texto devuelve todas menos el origen', () => {
    const r = buscarEstaciones('', { excluirId: 'parada_uni' });
    expect(r.length).toBe(43);
  });
});

describe('horarios', () => {
  it('entiende las claves de días', () => {
    expect(diasDeClave('lunes_viernes')).toEqual([1, 2, 3, 4, 5]);
    expect(diasDeClave('lunes_sabado')).toEqual([1, 2, 3, 4, 5, 6]);
    expect(diasDeClave('sabado_domingo')).toEqual([6, 0]);
    expect(diasDeClave('viernes_sabado')).toEqual([5, 6]);
    expect(diasDeClave('domingo')).toEqual([0]);
  });
  it('entiende varios tramos en un día', () => {
    expect(tramosHorarios('05:00 - 10:00 / 16:30 - 20:30')).toEqual([[300, 600], [990, 1230]]);
  });
  it('Regular B no opera martes 07:00 pero sí a las 10:00', () => {
    expect(enServicio(linea('REG_B'), null, MARTES_07)).toBe(false);
    expect(enServicio(linea('REG_B'), null, MARTES_10)).toBe(true);
  });
  it('Superexpreso Norte: dos franjas', () => {
    const sx = linea('SUPEREXPRESO_NORTE_NARANJAL_NS');
    expect(enServicio(sx, null, MARTES_07)).toBe(true);
    expect(enServicio(sx, null, new Date(2026, 8, 29, 12, 0))).toBe(false);
    expect(enServicio(sx, null, MARTES_18)).toBe(true);
    expect(enServicio(sx, null, DOMINGO_07)).toBe(false);
  });
  it('Expreso 13 ya no opera fines de semana', () => {
    expect(enServicio(linea('EXP_13_NS'), null, DOMINGO_07)).toBe(false);
    expect(enServicio(linea('EXP_13_NS'), null, MARTES_07)).toBe(true);
  });
  it('Lechucero cruza medianoche (sábado 02:00 cuenta como viernes)', () => {
    const n = linea('LECHUCERO');
    expect(enServicio(n, null, new Date(2026, 9, 3, 2, 0))).toBe(true);
    expect(enServicio(n, null, MARTES_10)).toBe(false);
  });
  it('Expreso 1 sábado usa el horario de fin de semana', () => {
    expect(enServicio(linea('EXP_1_NS'), null, new Date(2026, 9, 3, 6, 0))).toBe(false);
    expect(enServicio(linea('EXP_1_NS'), null, new Date(2026, 9, 3, 7, 0))).toBe(true);
  });
});

describe('líneas por estación', () => {
  it('UNI: una entrada por línea (sin duplicar sentidos)', () => {
    const nombres = lineasEnEstacion('parada_uni').map((l) => l.nombre);
    expect(nombres).toEqual(expect.arrayContaining(['Regular A', 'Regular B', 'Expreso 9']));
    expect(new Set(nombres).size).toBe(nombres.length);
  });
});

describe('sugerencias', () => {
  it('UNI → Estación Central (martes 07:00): directas y hacia el sur', () => {
    const r = sugerirRutas('parada_uni', 'parada_central', { fecha: MARTES_07 });
    expect(r[0].enServicio).toBe(true);
    expect(r[0].transbordo).toBeNull();
    expect(r[0].stops[0]).toBe('Estación UNI');
    expect(r[0].stops[r[0].stops.length - 1]).toBe('Estación Central');
    expect(r[0].sentido).toBe('Norte a Sur');
  });
  it('sentido contrario usa el servicio Sur a Norte', () => {
    const r = sugerirRutas('parada_central', 'parada_uni', { fecha: MARTES_10 });
    expect(r[0].sentido).toBe('Sur a Norte');
    expect(r[0].lineaIds[0]).toMatch(/_SN$|^REG_B$|^EXP_5$/);
  });
  it('Expreso 3 solo va de Benavides hacia Naranjal', () => {
    const ida = sugerirRutas(id('Benavides'), id('Naranjal'), { fecha: MARTES_18 });
    expect(ida.some((r) => r.lineaIds.includes('EXP_3'))).toBe(true);
    const vuelta = sugerirRutas(id('Naranjal'), id('Benavides'), { fecha: MARTES_18 });
    expect(vuelta.some((r) => r.lineaIds.includes('EXP_3'))).toBe(false);
  });
  it('recorridos distintos por sentido: Expreso 1 de vuelta no para en 28 de Julio', () => {
    const vuelta = sugerirRutas(id('28 de Julio'), id('Estación Central'), { fecha: MARTES_10 });
    expect(vuelta.some((r) => r.lineaIds.includes('EXP_1_SN'))).toBe(false);
    const ida = sugerirRutas(id('Estación Central'), id('28 de Julio'), { fecha: MARTES_10 });
    expect(ida.some((r) => r.lineaIds.includes('EXP_1_NS'))).toBe(true);
  });
  it('propone transbordo cuando no hay directa', () => {
    const r = sugerirRutas(id('Chimpu Ocllo'), id('Matellini'), { fecha: MARTES_10 });
    expect(r.length).toBeGreaterThan(0);
    expect(r[0].transbordo).not.toBeNull();
    expect(r[0].stops[0]).toBe('Chimpu Ocllo');
    expect(r[0].stops[r[0].stops.length - 1]).toBe('Matellini');
  });
  it('arma una frase para leer', () => {
    const r = sugerirRutas('parada_uni', 'parada_central', { fecha: MARTES_07 });
    expect(fraseRuta(r[0], 1)).toMatch(/^Opción 1: .+paradas?,/);
  });
  it('mismo origen y destino no da sugerencias', () => {
    expect(sugerirRutas('parada_uni', 'parada_uni')).toEqual([]);
  });
  it('todas las parejas de estaciones, a varias horas y días, sin error', () => {
    for (const f of [MARTES_07, MARTES_18, SABADO_13, DOMINGO_07, new Date(2026, 9, 3, 1, 0)]) {
      for (const a of ESTACIONES) for (const b of ESTACIONES) {
        if (a.id !== b.id) expect(() => sugerirRutas(a.id, b.id, { fecha: f })).not.toThrow();
      }
    }
  });
});

describe('coordenadas', () => {
  it('la UNI usa la medición verificada de la app de mapeo', () => {
    const datos = require('../../../data/metropolitano_lima.json');
    const uni = datos.paraderos.find((p) => p.id === 'parada_uni');
    expect(uni.verificado).toBe(true);
    expect(uni.fuente).toBe('medido');
    expect(uni.lat).toBeCloseTo(-12.02376, 4);
    expect(uni.lng).toBeCloseTo(-77.04956, 4);
  });
  it('ninguna estación perdió su coordenada original', () => {
    const datos = require('../../../data/metropolitano_lima.json');
    for (const p of datos.paraderos) {
      expect(Number.isFinite(p.lat_lineal) && Number.isFinite(p.lng_lineal)).toBe(true);
    }
  });
});
