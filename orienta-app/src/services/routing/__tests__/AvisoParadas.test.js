/**
 * Repite los viajes reales del 7/10/2026 (registros de la app en el bus) y
 * comprueba que cada "Próxima parada" suene DESPUÉS de que el bus dejó la
 * parada anterior y ANTES de llegar a la siguiente, y que "¡Llegaste!" suene.
 *
 * campo/viajes_2026-10-07.json: lecturas de GPS de cada viaje
 * ([t, lat, lng, precisión, velocidad]) y los momentos en que se marcó
 * "bus en parada" en la app.
 */
import viajes from './campo/viajes_2026-10-07.json';
import { prepararRuta, procesarLectura, estadoInicial } from '../AvisoParadas';
import { coordenadasPorSentido } from '../../../hooks/useNavigation';

jest.mock('react-redux', () => ({ useSelector: jest.fn() }));

// A qué parada (índice en la ruta) corresponde cada marca "bus en parada".
// Angamos → Tacna: la 1.ª marca se hizo esperando en Angamos y Colmena no se marcó.
const MARCA_A_PARADA = {
  'Regular A:Estación UNI': [1, 2, 3, 4, 5, 6, 7],
  'Regular C:Estación Central': [1, 2, 3, 4, 5, 6, 7, 8],
  'Regular C:Angamos': [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11],
};

const repetir = (viaje) => {
  const coords = coordenadasPorSentido(viaje.paradas);
  const stops = viaje.paradas.map((name, k) => ({ name, coords: coords[k] }));
  const ruta = prepararRuta(stops);
  let est = estadoInicial();
  const eventos = [];
  for (const [t, latitude, longitude, accuracy, speed] of viaje.gps) {
    const r = procesarLectura(ruta, est, { latitude, longitude, accuracy, speed });
    est = r.estado;
    r.eventos.forEach((e) => eventos.push({ ...e, t }));
  }
  return { eventos, ultima: stops.length - 1 };
};

describe.each(viajes.map((v) => [`${v.linea}: ${v.desde} → ${v.hacia}`, v]))('%s', (_n, viaje) => {
  const { eventos, ultima } = repetir(viaje);
  const mapa = MARCA_A_PARADA[`${viaje.linea}:${viaje.desde}`];
  const enParada = new Map(mapa.map((k, i) => [k, viaje.paradasReales[i]]));

  it('cada "Próxima parada" suena después de dejar la anterior y antes de llegar', () => {
    const proximas = eventos.filter((e) => e.tipo === 'proxima');
    expect(proximas.length).toBeGreaterThan(0);
    for (const e of proximas) {
      const anterior = enParada.get(e.indice - 1);
      const llegada = enParada.get(e.indice);
      if (anterior) expect([e.indice, e.t > anterior]).toEqual([e.indice, true]);
      if (llegada) expect([e.indice, e.t < llegada]).toEqual([e.indice, true]);
    }
  });

  it('avisa todas las paradas, en orden y sin repetir', () => {
    const indices = eventos.filter((e) => e.tipo === 'proxima').map((e) => e.indice);
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
    expect(new Set(indices).size).toBe(indices.length);
    expect(indices[indices.length - 1]).toBe(ultima);
  });

  it('dice "¡Llegaste!" una vez, cerca de la parada final', () => {
    const llegadas = eventos.filter((e) => e.tipo === 'llegada');
    expect(llegadas).toHaveLength(1);
    const fin = enParada.get(ultima);
    expect(Math.abs(llegadas[0].t - fin)).toBeLessThan(60_000);
  });
});
