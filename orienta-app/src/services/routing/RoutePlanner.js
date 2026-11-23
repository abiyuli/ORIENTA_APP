// ── RoutePlanner: estaciones y líneas del Metropolitano (sin red) ────────────
//
// Todo sale de src/data/metropolitano_lima.json (formato corregido):
//   paraderos: [{ id, nombre, lat, lng }]
//   lineas:    [{ id, codigo, sentido, origen, destino, horario, paraderos_orden }]
//     · una entrada POR SENTIDO (REG_A_NS / REG_A_SN), cada una con su propio
//       orden de paradas; o una sola con sentido "Ambos Sentidos".
//     · horario: { lunes_viernes: "05:00 - 10:00 / 16:30 - 20:30", sabado: …, domingo: … }
// Funciones puras: se prueban sin teléfono.
//
//   buscarEstaciones('ang')            → estaciones que coinciden (sin tildes)
//   lineasEnEstacion('parada_uni')     → líneas que paran ahí (una por nombre)
//   sugerirRutas(origenId, destinoId)  → opciones directas o con 1 transbordo

import datos from '../../data/metropolitano_lima.json';

// ---------- utilidades ----------

/** minúsculas, sin tildes ni signos: "Estación Pacífico" → "estacion pacifico" */
export const normalizar = (texto = '') =>
  String(texto)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const distanciaMetros = (lat1, lng1, lat2, lng2) => {
  const rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

// ---------- estaciones ----------

export const ESTACIONES = (datos.paraderos ?? []).map((p) => ({
  id: p.id,
  name: p.nombre,
  lat: p.lat,
  lng: p.lng,
  // Punto exacto donde para el bus en cada sentido (si se midió en campo).
  andenes: p.andenes ?? null,
  _norm: normalizar(p.nombre),
}));

const POR_ID = new Map(ESTACIONES.map((e) => [e.id, e]));
export const estacionPorId = (id) => POR_ID.get(id) ?? null;
export const estacionPorNombre = (nombre) => {
  const n = normalizar(nombre);
  const sinPrefijo = (s) => s.replace(/^(estacion|terminal) /, '');
  return (
    ESTACIONES.find((e) => e._norm === n) ??
    // "Terminal Naranjal" (favoritos/historial guardados antes) encuentra "Naranjal"
    ESTACIONES.find((e) => sinPrefijo(e._norm) === sinPrefijo(n)) ??
    null
  );
};

// ---------- líneas ----------

const tipoDe = (nombre) => {
  const n = normalizar(nombre);
  if (n.startsWith('superexpreso')) return 'superexpreso';
  if (n.startsWith('expreso')) return 'expreso';
  if (n.startsWith('regular')) return 'regular';
  if (n.startsWith('lechucero')) return 'nocturno';
  return 'otro';
};

// Contraste ≥ 7:1 con texto blanco (antes regular #0066CC 5.6:1, expreso #CC3300 5.2:1).
const COLOR_TIPO = { regular: '#004C99', expreso: '#9C2700', superexpreso: '#7A00A8', nocturno: '#003366', otro: '#444444' };

/** Código corto para el distintivo: A, B, E1, SX, SXN, N. */
const codigoCorto = (nombre) => {
  const n = normalizar(nombre);
  if (n.startsWith('regular')) return nombre.replace(/^Regular\s+/i, '');
  if (n.startsWith('expreso')) return 'E' + nombre.replace(/\D/g, '');
  if (n === 'superexpreso norte') return 'SXN';
  if (n.startsWith('superexpreso')) return 'SX';
  if (n.startsWith('lechucero')) return 'N';
  return nombre.slice(0, 3).toUpperCase();
};

const ORDEN_TIPO = { superexpreso: 0, expreso: 1, regular: 2, nocturno: 3, otro: 4 };

/** Cada entrada es un servicio con sentido propio (o de ambos sentidos). */
export const LINEAS = (datos.lineas ?? []).map((l) => {
  const tipo = tipoDe(l.codigo);
  return {
    id: l.id,
    nombre: l.codigo,
    tipo,
    color: l.color ?? COLOR_TIPO[tipo],
    codigo: codigoCorto(l.codigo),
    sentido: l.sentido,
    ambosSentidos: normalizar(l.sentido) === 'ambos sentidos',
    origen: l.origen,
    destino: l.destino,
    horario: l.horario ?? {},
    paraderos: (l.paraderos_orden ?? []).filter((id) => POR_ID.has(id)),
  };
});

const serviciosEn = (estacionId) => LINEAS.filter((l) => l.paraderos.includes(estacionId));

/** Líneas que paran en una estación (una por nombre), más rápidas primero. */
export const lineasEnEstacion = (estacionId) => {
  const porNombre = new Map();
  for (const l of serviciosEn(estacionId)) {
    if (!porNombre.has(l.nombre)) {
      porNombre.set(l.nombre, { id: normalizar(l.nombre).replace(/ /g, '_'), nombre: l.nombre, codigo: l.codigo, color: l.color, tipo: l.tipo });
    }
  }
  return [...porNombre.values()].sort(
    (a, b) => ORDEN_TIPO[a.tipo] - ORDEN_TIPO[b.tipo] || a.nombre.localeCompare(b.nombre, 'es', { numeric: true })
  );
};

/** "Regular A, Regular B y Expreso 9" */
export const enumerar = (items) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;

// ---------- búsqueda ----------

/**
 * Coincidencias mientras el usuario escribe. Sin texto devuelve todas.
 * Orden: empieza igual > alguna palabra empieza igual > contiene.
 */
export const buscarEstaciones = (consulta, { excluirId = null } = {}) => {
  const q = normalizar(consulta);
  const base = ESTACIONES.filter((e) => e.id !== excluirId);
  if (!q) return [...base].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const puntaje = (e) => {
    const sinPrefijo = e._norm.replace(/^(estacion|terminal) /, '');
    if (e._norm.startsWith(q) || sinPrefijo.startsWith(q)) return 0;
    if (e._norm.split(' ').some((p) => p.startsWith(q))) return 1;
    if (e._norm.includes(q)) return 2;
    return -1;
  };
  return base
    .map((e) => ({ e, p: puntaje(e) }))
    .filter((x) => x.p >= 0)
    .sort((a, b) => a.p - b.p || a.e.name.localeCompare(b.e.name, 'es'))
    .map((x) => x.e);
};

// ---------- horarios ----------

// Índices de Date.getDay(): 0 = domingo … 6 = sábado
const DIA = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };

/** "lunes_viernes" → [1..5]; "sabado_domingo" → [6,0]; "viernes_sabado" → [5,6]; "domingo" → [0] */
export const diasDeClave = (clave) => {
  const partes = normalizar(String(clave).replace(/_/g, ' ')).split(' ').filter((p) => p in DIA);
  if (partes.length === 1) return [DIA[partes[0]]];
  if (partes.length === 2) {
    const dias = [];
    for (let d = DIA[partes[0]]; ; d = (d + 1) % 7) {
      dias.push(d);
      if (d === DIA[partes[1]] || dias.length > 7) break;
    }
    return dias;
  }
  return [];
};

const aMin = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** "05:00 - 10:00 / 16:30 - 20:30" → [[300, 600], [990, 1230]] */
export const tramosHorarios = (texto) =>
  String(texto ?? '')
    .split('/')
    .map((r) => r.split('-').map(aMin))
    .filter((r) => r.length === 2 && r[0] != null && r[1] != null);

/**
 * ¿Opera el servicio en esa fecha y hora? null si no tiene horario legible.
 * (El segundo parámetro se mantiene por compatibilidad; el sentido ya viene
 * en cada servicio.)
 */
export const enServicio = (linea, _sentido, fecha = new Date()) => {
  const reglas = Object.entries(linea?.horario ?? {})
    .map(([clave, texto]) => ({ dias: diasDeClave(clave), tramos: tramosHorarios(texto) }))
    .filter((r) => r.dias.length && r.tramos.length);
  if (!reglas.length) return null;
  const hoy = fecha.getDay();
  const ayer = (hoy + 6) % 7;
  const ahora = fecha.getHours() * 60 + fecha.getMinutes();
  return reglas.some(({ dias, tramos }) =>
    tramos.some(([ini, fin]) => {
      if (ini <= fin) return dias.includes(hoy) && ahora >= ini && ahora <= fin;
      // Cruza medianoche (Lechucero 23:30–04:00): cuenta desde el día indicado.
      return (dias.includes(hoy) && ahora >= ini) || (dias.includes(ayer) && ahora <= fin);
    })
  );
};

/** Horario de hoy en texto ("05:00 - 23:00"), o el primero si hoy no opera. */
const textoHorario = (linea, fecha = new Date()) => {
  const entradas = Object.entries(linea.horario ?? {});
  const hoy = entradas.find(([clave]) => diasDeClave(clave).includes(fecha.getDay()));
  return (hoy ?? entradas[0])?.[1] ?? null;
};

// ---------- sugerencias ----------

const sentidoGeografico = (origen, destino) => (destino.lat < origen.lat ? 'Norte a Sur' : 'Sur a Norte');

/** Tramo en un servicio entre dos estaciones, o null si no puede hacerlo. */
const tramo = (linea, origenId, destinoId, fecha) => {
  const i = linea.paraderos.indexOf(origenId);
  const j = linea.paraderos.indexOf(destinoId);
  if (i < 0 || j < 0 || i === j) return null;
  // Servicio con sentido propio: solo se recorre en el orden de su lista.
  if (!linea.ambosSentidos && j < i) return null;
  const ids = i < j ? linea.paraderos.slice(i, j + 1) : linea.paraderos.slice(j, i + 1).reverse();
  const o = POR_ID.get(origenId);
  const d = POR_ID.get(destinoId);
  const sentido = linea.ambosSentidos ? sentidoGeografico(o, d) : linea.sentido;
  return {
    linea,
    ids,
    paradas: ids.length - 1,
    sentido,
    haciaTexto: sentido === 'Norte a Sur' ? 'hacia el sur' : 'hacia el norte',
    enServicio: enServicio(linea, sentido, fecha),
    horario: textoHorario(linea, fecha),
  };
};

/** Convierte una sugerencia al objeto `route` que usan RouteCard y NavigationScreen. */
const aRoute = (tramos, origen, destino) => {
  const [t1, t2] = tramos;
  const ids = t2 ? [...t1.ids, ...t2.ids.slice(1)] : t1.ids;
  const paradas = ids.length - 1;
  const transbordo = t2 ? POR_ID.get(t1.ids[t1.ids.length - 1]) : null;
  const enServ = tramos.every((t) => t.enServicio !== false);
  const nombre = t2 ? `${t1.linea.nombre} + ${t2.linea.nombre}` : t1.linea.nombre;
  const detalle = [
    t1.haciaTexto,
    `${paradas} ${paradas === 1 ? 'parada' : 'paradas'}`,
    transbordo ? `transbordo en ${transbordo.name}` : 'sin transbordo',
    t1.enServicio === null ? null : enServ ? 'en servicio ahora' : 'fuera de horario ahora',
  ].filter(Boolean);
  return {
    id: `${tramos.map((t) => t.linea.id).join('+')}:${origen.id}:${destino.id}`,
    lineaIds: tramos.map((t) => t.linea.id),
    line: t2 ? `${t1.linea.codigo}+${t2.linea.codigo}` : t1.linea.codigo,
    name: nombre,
    spokenName: nombre,
    color: t1.linea.color,
    tipo: t1.linea.tipo,
    direction: detalle.join(' · '),
    sentido: t1.sentido,
    stops: ids.map((id) => POR_ID.get(id).name),
    stopIds: ids,
    paradas,
    transbordo: transbordo ? { id: transbordo.id, name: transbordo.name, lineaSiguiente: t2.linea.nombre } : null,
    enServicio: enServ,
    horario: t1.horario,
    origen: { id: origen.id, name: origen.name },
    destino: { id: destino.id, name: destino.name },
  };
};

/**
 * Sugerencias de origen a destino, la mejor primero:
 * en servicio > sin transbordo > menos paradas > más rápida (superexpreso, expreso, regular).
 */
export const sugerirRutas = (origenId, destinoId, { fecha = new Date(), maximo = 5 } = {}) => {
  const origen = POR_ID.get(origenId);
  const destino = POR_ID.get(destinoId);
  if (!origen || !destino || origenId === destinoId) return [];

  const puntaje = (r) =>
    (r.enServicio ? 0 : 10_000) + (r.transbordo ? 1_000 : 0) + r.paradas * 10 + (ORDEN_TIPO[r.tipo] ?? 5);

  let rutas = LINEAS.map((l) => tramo(l, origenId, destinoId, fecha))
    .filter(Boolean)
    .map((t) => aRoute([t], origen, destino));

  // Sin directa en servicio: probar con un transbordo.
  if (!rutas.some((r) => r.enServicio)) {
    const conTransbordo = [];
    for (const l1 of serviciosEn(origenId)) {
      for (const x of l1.paraderos) {
        if (x === origenId || x === destinoId) continue;
        const t1 = tramo(l1, origenId, x, fecha);
        if (!t1) continue;
        for (const l2 of serviciosEn(destinoId)) {
          if (l2.nombre === l1.nombre) continue;
          const t2 = tramo(l2, x, destinoId, fecha);
          if (t2) conTransbordo.push(aRoute([t1, t2], origen, destino));
        }
      }
    }
    rutas = rutas.concat(conTransbordo);
  }

  // Una sola opción por combinación de líneas (la mejor).
  const mejores = new Map();
  for (const r of rutas.sort((a, b) => puntaje(a) - puntaje(b))) {
    if (!mejores.has(r.name)) mejores.set(r.name, r);
  }
  return [...mejores.values()].slice(0, maximo);
};

/** Frase para leer una sugerencia en voz alta. */
export const fraseRuta = (r, n) =>
  `${n ? `Opción ${n}: ` : ''}${r.spokenName}, ${r.direction.replace(/ · /g, ', ')}.`;
