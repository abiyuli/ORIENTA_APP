import { planAnden, elegirEntrada } from '../auraEstaciones';
import { estacionPorNombre } from '../../routing/RoutePlanner';
import mapa from '../../../data/aura/aura_mapas.json';

// Opciones como las da el núcleo: SIN lat/lng en los puntos (Kotlin no los guarda).
const opciones = {
  centros: mapa.centros.map((c) => ({
    ...c,
    zonas: c.zonas.map((z) => ({ id: z.id, nombre: z.nombre, puntos: z.puntos.map(({ lat, lng, lado, geoNota, ...p }) => p) })),
  })),
};
const UNI = estacionPorNombre('UNI');
const NORTE = { latitude: -12.02378, longitude: -77.04955, accuracy: 8 };
const SUR = { latitude: -12.02450, longitude: -77.04975, accuracy: 8 };

test('UNI tiene dos entradas: norte (origen) y sur', () => {
  const z = opciones.centros.find((c) => c.nombre === 'Estación UNI').zonas[0];
  const nombres = z.puntos.filter((p) => p.tipo === 'origen' || p.tipo === 'entrada').map((p) => p.nombre);
  expect(nombres).toEqual(['Entrada norte de la estación', 'Entrada sur de la estación']);
});

test('la guía empieza en la entrada más cercana al GPS', () => {
  expect(planAnden(opciones, UNI, 'Sur a Norte', null, NORTE)).toMatchObject({ entrada: 'Entrada norte de la estación', entradaPor: 'gps' });
  expect(planAnden(opciones, UNI, 'Sur a Norte', null, SUR)).toMatchObject({ entrada: 'Entrada sur de la estación', entradaPor: 'gps' });
});

test('sin GPS, con GPS malo o a mitad de camino: la entrada norte de siempre', () => {
  expect(planAnden(opciones, UNI, 'Sur a Norte', null, null).entrada).toBe('Entrada norte de la estación');
  expect(planAnden(opciones, UNI, 'Sur a Norte', null, { ...SUR, accuracy: 60 }).entradaPor).toBe('defecto');
  const medio = { latitude: (NORTE.latitude + SUR.latitude) / 2, longitude: (NORTE.longitude + SUR.longitude) / 2, accuracy: 5 };
  expect(planAnden(opciones, UNI, 'Sur a Norte', null, medio).entradaPor).toBe('defecto');
});

test('zona con una sola entrada: no cambia nada', () => {
  const pts = [{ id: 'a', nombre: 'Entrada', tipo: 'origen' }, { id: 'b', nombre: 'Embarque 1', tipo: 'destino' }];
  expect(elegirEntrada(pts, SUR)).toEqual({ entrada: pts[0], por: 'unica' });
});
