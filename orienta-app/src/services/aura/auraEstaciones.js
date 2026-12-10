// Relaciona una estación del Metropolitano con su mapa interior AURA (si ya se
// grabó con la app de mapeo) y elige a qué andén guiar según el sentido.

import { normalizar, distanciaMetros, estacionPorId } from '../routing/RoutePlanner';
import mapaBase from '../../data/aura/aura_mapas.json';

// lat/lng de las entradas, leídos del mapa que viene con la app: el núcleo (Kotlin) no
// los devuelve en opciones() porque no son parte de su modelo de punto.
const GEO_PUNTOS = new Map(
  (mapaBase?.centros ?? []).flatMap((c) => (c.zonas ?? []).flatMap((z) => (z.puntos ?? [])))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
    .map((p) => [p.id, { lat: p.lat, lng: p.lng }]),
);
const geoDe = (p) => (Number.isFinite(p?.lat) && Number.isFinite(p?.lng) ? { lat: p.lat, lng: p.lng } : GEO_PUNTOS.get(p?.id) ?? null);

const RADIO_M = 300;
const VACIAS = new Set(['estacion', 'terminal', 'metropolitano', 'ejemplo', 'de', 'del', 'la', 'el', 'y']);
const claves = (t) => normalizar(t).split(' ').filter((p) => p && !VACIAS.has(p));

/** Centro AURA de la estación: por coordenada (≤300 m) o, si no hay, por nombre. */
export const buscarCentro = (opciones, station) => {
  const centros = opciones?.centros ?? [];
  if (!station || !centros.length) return null;
  const est = estacionPorId(station.id) ?? station;

  if (est.lat != null && est.lng != null) {
    const cerca = centros
      .filter((c) => c.lat != null && c.lng != null)
      .map((c) => ({ c, d: distanciaMetros(est.lat, est.lng, c.lat, c.lng) }))
      .filter((x) => x.d <= RADIO_M)
      .sort((a, b) => a.d - b.d);
    if (cerca.length) return cerca[0].c;
  }

  const buscadas = claves(est.name ?? station.name);
  if (!buscadas.length) return null;
  return centros.find((c) => {
    const palabras = new Set(claves(c.nombre));
    return buscadas.every((p) => palabras.has(p));
  }) ?? null;
};

/**
 * Líneas que atiende un punto de embarque, leídas de su nombre:
 *   "Embarque sur 1 (Línea A)"       → ['A']
 *   "Embarque norte 3 (línea 5 y 8)" → ['5', '8']
 *   "Embarque sur 3 (5 8 9)"         → ['5', '8', '9']
 * Lo que va antes del paréntesis ("sur 1") es el número del embarque, no una línea.
 */
export const lineasDeEmbarque = (nombre = '') => {
  const m = /\(([^)]*)\)/.exec(nombre);
  if (!m) return [];
  return (m[1].match(/\b([A-D]|\d{1,2})\b/gi) ?? []).map((t) => t.toUpperCase());
};

/** "Regular A" → 'A', "Expreso 9" → '9', "Expreso 13 + Expreso 1" → '13' (primer tramo). */
export const lineaDeRuta = (ruta) => {
  const nombre = String(ruta?.name ?? '').split('+')[0].trim();
  const reg = /^regular\s+([A-D])$/i.exec(nombre);
  if (reg) return reg[1].toUpperCase();
  const exp = /^expreso\s+(\d{1,2})$/i.exec(nombre);
  if (exp) return exp[1];
  return null;
};

const esEmbarque = (p) =>
  p.tipo === 'destino' || /\b(anden|embarque)\b/.test(normalizar(p.nombre));

/**
 * Plan de guía interior: desde la entrada hasta el punto de embarque que
 * corresponde a la LÍNEA y al SENTIDO del viaje.
 * Prioridad: sentido + línea > solo línea > solo sentido > cualquier embarque.
 * ("Embarque norte" = donde se toman los buses que van hacia el norte.)
 * @param sentido 'Norte a Sur' | 'Sur a Norte'
 * @param ruta    objeto route de la navegación (para saber la línea)
 * @param posicion GPS de la persona ({latitude, longitude, accuracy}) para elegir la entrada
 * @returns {{centroId, zonaId, origenId, destinoId, anden, entrada, entradaPor}|null}
 */
/**
 * Entrada por la que empieza la guía. Si la zona tiene varias (UNI: norte y sur), se
 * elige la más cercana a la posición GPS de la persona, siempre que el GPS sea usable
 * y una entrada esté claramente más cerca (≥ DIF_ENTRADAS_M). Sin eso: la de tipo
 * 'origen' (la de siempre). Cada entrada puede traer lat/lng (ver aura_mapas.json).
 * @returns {{ entrada, por:'gps'|'unica'|'defecto' }}
 */
export const GPS_ENTRADA_MAX_M = 35;
export const DIF_ENTRADAS_M = 15;
export const elegirEntrada = (puntos = [], posicion = null) => {
  const entradas = puntos.filter((p) => p.tipo === 'origen' || p.tipo === 'entrada');
  const porDefecto =
    puntos.find((p) => p.tipo === 'origen') ??
    puntos.find((p) => p.tipo === 'entrada') ??
    puntos.find((p) => /entrada|ingreso/.test(normalizar(p.nombre)));
  if (entradas.length < 2) return { entrada: porDefecto, por: 'unica' };
  const lat = posicion?.latitude ?? posicion?.lat;
  const lng = posicion?.longitude ?? posicion?.lng;
  const precision = posicion?.accuracy ?? 0;
  const conGeo = entradas.map((p) => ({ p, g: geoDe(p) })).filter((x) => x.g);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || precision > GPS_ENTRADA_MAX_M || conGeo.length < 2) {
    return { entrada: porDefecto, por: 'defecto' };
  }
  const orden = conGeo
    .map(({ p, g }) => ({ p, d: distanciaMetros(lat, lng, g.lat, g.lng) }))
    .sort((a, b) => a.d - b.d);
  if (orden[1].d - orden[0].d < DIF_ENTRADAS_M) return { entrada: porDefecto, por: 'defecto' };
  return { entrada: orden[0].p, por: 'gps' };
};

export const planAnden = (opciones, station, sentido, ruta = null, posicion = null) => {
  const centro = buscarCentro(opciones, station);
  if (!centro) return null;
  const buscado = sentido === 'Sur a Norte' ? 'norte' : 'sur';
  const linea = lineaDeRuta(ruta);
  const vaAl = (p) => normalizar(p.nombre).split(' ').includes(buscado);
  const sirve = (p) => linea != null && lineasDeEmbarque(p.nombre).includes(linea);
  // Se busca en TODAS las zonas de la estación, de la coincidencia más exacta a la menos:
  // un mapa recién grabado con embarques sin nombre ("Embarque", "E") queda primero en la
  // lista y antes ganaba con su primer punto, aunque otra zona tuviera el embarque de la
  // línea y el sentido (riesgo visto el 22/11/2026: una grabación de Central guardada en la UNI).
  const criterios = [(p) => vaAl(p) && sirve(p), sirve, vaAl, () => true];
  const zonas = (centro.zonas ?? []).map((zona) => {
    const puntos = zona.puntos ?? [];
    const { entrada, por } = elegirEntrada(puntos, posicion);
    return { zona, entrada, por, andenes: puntos.filter(esEmbarque) };
  }).filter((z) => z.entrada && z.andenes.length);
  for (const criterio of criterios) {
    for (const { zona, entrada, por, andenes } of zonas) {
      const anden = andenes.find(criterio);
      if (anden) return { centroId: centro.id, zonaId: zona.id, origenId: entrada.id, destinoId: anden.id, anden, entrada: entrada.nombre, entradaPor: por };
    }
  }
  return null;
};
