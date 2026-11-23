/**
 * Grabar un mapa interior caminando, desde la pantalla "Prueba guía interior".
 *
 * Forma del mapa: una ESPINA (pasillo) con ramas cortas a cada embarque.
 *   Entrada ─ Torniquetes ─ Pasillo 1 ─ Pasillo 2 ─ …     (tipo referencia)
 *                              │  │        │  │
 *                             N3  S1      N2  S2           (tipo destino)
 *
 * Las conexiones se crean solas:
 *   · un punto de PASILLO se une al pasillo anterior (o a la entrada);
 *   · un EMBARQUE se une SOLO al último pasillo guardado (nunca a otro
 *     embarque: así se evita el zigzag del mapa del 30/09).
 * El punto de CONTROL (volver a la entrada al final) no entra al mapa: sirve
 * para saber cuánto se desvió la medición.
 *
 * Lógica pura (sin React ni almacenamiento): se prueba sin teléfono.
 */
import { idEmbarque } from '../vision/PoliticaVision';

export const TIPO = { PASILLO: 'pasillo', EMBARQUE: 'embarque', CONTROL: 'control' };

// Un pasillo guardado a menos de esto del embarque anterior = no se contó ningún paso de
// vuelta (ConfirmadorPasos descarta las rachas de menos de 3 pasos). Mismo valor que
// VUELTA_PERDIDA_M en datos/mapas-interiores/preparar_mapa.py.
export const VUELTA_PERDIDA_M = 0.3;

const red = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export const nuevaGrabacion = ({ ahora = new Date() } = {}) => ({
  id: `zn_gr${ahora.getTime().toString(36)}`,
  iniciada: ahora.toISOString(),
  puntos: [],       // formato del mapa (id, nombre, tipo, x, y, z, nivel, createdAt)
  conexiones: [],
  ultimoPasilloId: null,
  pilaPasillo: [],  // ultimoPasilloId antes de cada punto (para deshacer)
  control: null,    // { x, y, derivaM }
  seq: 0,
});

/** Nombre que se propone para el siguiente punto de ese tipo. */
export const nombreSugerido = (g, tipo) => {
  if (!g || !g.puntos.length) return 'Entrada de la estación';
  if (tipo === TIPO.PASILLO) {
    const n = g.puntos.filter((p) => /^pasillo \d+$/i.test(p.nombre)).length;
    return `Pasillo ${n + 1}`;
  }
  if (tipo === TIPO.EMBARQUE) return 'Embarque ';
  return 'Control';
};

/**
 * ¿El nombre del embarque sirve para la app y para el OCR?
 * @returns {string|null} aviso, o null si está bien
 */
export const avisoNombre = (tipo, nombre = '') => {
  const t = String(nombre).trim();
  if (!t) return 'Falta el nombre.';
  if (tipo !== TIPO.EMBARQUE) return null;
  const id = idEmbarque(t);
  if (!id.sentido || !id.num) {
    return 'El nombre debería ser como "Embarque Norte 1 (Línea A)": con Norte o Sur, el número y las líneas entre paréntesis.';
  }
  if (!/\(.+\)/.test(t)) return 'Faltan las líneas entre paréntesis, por ejemplo "(Línea A)" o "(5, 8, 9)".';
  return null;
};

/**
 * Guarda un punto en la posición actual.
 * @returns {{ g, punto, unidoA: string|null, derivaM?: number, vueltaPerdida?: boolean }}
 */
export const agregarPunto = (g, { nombre, tipo, x, y, nivel = 0, ahora = new Date() }) => {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Sin posición: toca primero "Fijar en la entrada".');

  if (tipo === TIPO.CONTROL) {
    const origen = g.puntos[0];
    const derivaM = origen ? red(dist({ x, y }, origen), 2) : null;
    return { g: { ...g, control: { x: red(x), y: red(y), derivaM } }, punto: null, unidoA: null, derivaM };
  }

  const primero = g.puntos.length === 0;
  const previo = g.puntos[g.puntos.length - 1];
  const vueltaPerdida = tipo === TIPO.PASILLO && previo?.tipo === 'destino' && dist({ x, y }, previo) < VUELTA_PERDIDA_M;
  const seq = g.seq + 1;
  const punto = {
    id: `pt_${g.id.slice(3)}_${seq}`,
    nombre: String(nombre).trim() || nombreSugerido(g, tipo),
    tipo: primero ? 'origen' : tipo === TIPO.EMBARQUE ? 'destino' : 'referencia',
    x: red(x),
    y: red(y),
    z: 0,
    nivel,
    createdAt: ahora.toISOString(),
  };

  const conexiones = [...g.conexiones];
  const anterior = g.puntos.find((p) => p.id === g.ultimoPasilloId) ?? null;
  if (anterior) {
    conexiones.push({
      id: `cx_${g.id.slice(3)}_${seq}`,
      puntoAId: anterior.id,
      puntoBId: punto.id,
      distancia: red(dist(anterior, punto), 3),
      createdAt: ahora.toISOString(),
    });
  }
  // La entrada y los pasillos son la espina; los embarques son ramas.
  const esEspina = primero || tipo === TIPO.PASILLO;
  return {
    g: {
      ...g,
      seq,
      puntos: [...g.puntos, punto],
      conexiones,
      pilaPasillo: [...g.pilaPasillo, g.ultimoPasilloId],
      ultimoPasilloId: esEspina ? punto.id : g.ultimoPasilloId,
    },
    punto,
    unidoA: anterior?.nombre ?? null,
    vueltaPerdida,
  };
};

/** Quita el último punto guardado (y su conexión). */
export const deshacer = (g) => {
  if (!g?.puntos.length) return { g, quitado: null };
  const quitado = g.puntos[g.puntos.length - 1];
  return {
    g: {
      ...g,
      puntos: g.puntos.slice(0, -1),
      conexiones: g.conexiones.filter((c) => c.puntoAId !== quitado.id && c.puntoBId !== quitado.id),
      pilaPasillo: g.pilaPasillo.slice(0, -1),
      ultimoPasilloId: g.pilaPasillo[g.pilaPasillo.length - 1] ?? null,
    },
    quitado,
  };
};

/** Resumen corto para mostrar y decir. */
export const resumen = (g) => {
  const embarques = g?.puntos.filter((p) => p.tipo === 'destino').length ?? 0;
  const pasillos = g?.puntos.filter((p) => p.tipo === 'referencia').length ?? 0;
  return { total: g?.puntos.length ?? 0, embarques, pasillos };
};

/** Zona en el formato de aura_mapas.json (lo que lee el algoritmo). */
export const aZona = (g, { nombre = 'Estación (grabado en la app)', origenGps = null } = {}) => ({
  id: g.id,
  nombre,
  origen: { lat: origenGps?.lat ?? null, lng: origenGps?.lng ?? null, accuracy_m: origenGps?.accuracy_m ?? null },
  puntos: g.puntos.map((p) => ({ ...p })),
  conexiones: g.conexiones.map((c) => ({ ...c })),
  createdAt: g.iniciada,
});

/**
 * Mapa base + zona grabada: la zona grabada va PRIMERA en su estación, para
 * que la navegación ("Guíame al andén") la use antes que el mapa viejo.
 *
 * Excepción: si el mapa base ya trae la versión REVISADA de esa misma
 * grabación (zona con `basadoEn` = id grabado, la arma
 * datos/mapas-interiores/preparar_mapa.py), gana la revisada: la grabación
 * cruda que quedó guardada en el celular ya no se usa.
 */
export const yaRevisada = (base, grabado) =>
  (base?.centros ?? []).some((c) => c.id === grabado?.centroId && (c.zonas ?? []).some((z) => z.basadoEn === grabado?.zona?.id));

export const combinarMapa = (base, grabado) => {
  if (!base || !grabado?.zona || !grabado.centroId) return base;
  if (yaRevisada(base, grabado)) return base;
  return {
    ...base,
    generado: new Date().toISOString(),
    centros: (base.centros ?? []).map((c) =>
      c.id !== grabado.centroId
        ? c
        : { ...c, zonas: [grabado.zona, ...(c.zonas ?? []).filter((z) => z.id !== grabado.zona.id)] }
    ),
  };
};
