/**
 * Avisos de parada durante el viaje en bus (lógica pura, sin React).
 *
 * Calibrado con las pruebas de campo del 7/10/2026 (Regular A UNI→Central,
 * Regular C Central→Angamos y Angamos→Tacna). Lo que se corrigió:
 *
 *  1. "Próxima parada: X" se decía ANTES de que el bus llegara a la parada
 *     anterior. Antes bastaba con quedar más cerca del tramo siguiente; ahora
 *     se mide el avance A LO LARGO de la ruta y una parada solo se da por
 *     pasada cuando el bus va MARGEN_PASADA_M más allá de ella.
 *  2. Lecturas de GPS malas (red, túnel, Estación Central bajo tierra; hasta
 *     100 m de error) hacían saltar paradas. Las peores que PREC_MAX_M no
 *     mueven los avisos.
 *  3. "¡Llegaste!" nunca sonaba: el destino tenía coordenadas a 200–800 m de
 *     la parada real. (Datos corregidos en metropolitano_lima.json, con
 *     un punto por sentido en "andenes").
 */

export const PREC_MAX_M = 35;          // lecturas peores no cuentan para los avisos
export const PREC_MAX_LLEGADA_M = 60;  // bajo tierra (Central) el GPS no baja de ~35–50 m
export const MARGEN_PASADA_M = 60;     // parada pasada = 60 m más allá, a lo largo de la ruta
export const LATERAL_MAX_M = 250;      // más lejos que esto de la ruta: lectura dudosa
export const APROX_DESTINO_M = 300;    // "Aproximándote" (a lo largo de la ruta)
export const RADIO_LLEGADA_M = 60;     // "¡Llegaste!" (en línea recta) con el bus detenido…
export const RADIO_LLEGADA_EN_MOVIMIENTO_M = 25; // …o tan cerca aunque aún se mueva
export const VEL_DETENIDO_MS = 3;      // m/s; bajo tierra no hay velocidad (null) y se acepta

const RAD = Math.PI / 180;

/** Metros en un plano local alrededor de `o`. */
const aPlano = (o, p) => ({
  x: (p.longitude - o.longitude) * Math.cos(o.latitude * RAD) * 111320,
  y: (p.latitude - o.latitude) * 110540,
});

export const distanciaM = (a, b) => {
  const { x, y } = aPlano(a, b);
  return Math.hypot(x, y);
};

/** Prepara la ruta: distancia acumulada de cada parada. */
export const prepararRuta = (stops) => {
  const coords = stops.map((s) => s?.coords ?? null);
  const acumulada = [0];
  for (let k = 1; k < coords.length; k++) {
    const a = coords[k - 1];
    const b = coords[k];
    acumulada.push(acumulada[k - 1] + (a && b ? distanciaM(a, b) : 0));
  }
  return { coords, acumulada, ultima: coords.length - 1 };
};

/**
 * Avance (m) a lo largo de la ruta, buscando solo en los tramos cercanos a la
 * próxima parada (para que una lectura rara no lo lleve al otro extremo).
 */
export const avanceEnRuta = (ruta, loc, siguiente) => {
  let mejor = null;
  const desde = Math.max(0, siguiente - 2);
  const hasta = Math.min(ruta.ultima - 1, siguiente + 1);
  for (let k = desde; k <= hasta; k++) {
    const a = ruta.coords[k];
    const b = ruta.coords[k + 1];
    if (!a || !b) continue;
    const A = aPlano(loc, a);
    const B = aPlano(loc, b);
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, -(A.x * dx + A.y * dy) / L2));
    const lateral = Math.hypot(A.x + t * dx, A.y + t * dy);
    if (!mejor || lateral < mejor.lateral) {
      mejor = { lateral, avance: ruta.acumulada[k] + t * Math.sqrt(L2), tramo: k };
    }
  }
  return mejor;
};

export const estadoInicial = () => ({
  siguiente: 1,      // índice de la próxima parada (0 = origen)
  avance: 0,         // máximo avance aceptado (m)
  estado: 'in_route',
  distDestinoM: null,
});

/**
 * Procesa una lectura de GPS. Devuelve el nuevo estado y los eventos:
 *  { tipo: 'proxima', indice }   → decir "Próxima parada: …"
 *  { tipo: 'aproximando' }       → "Aproximándote a tu destino"
 *  { tipo: 'llegada' }           → "¡Llegaste!"
 */
export const procesarLectura = (ruta, est, loc) => {
  const eventos = [];
  if (!loc || ruta.ultima < 1 || est.estado === 'arrived') return { estado: est, eventos };
  const prec = loc.accuracy ?? 999;
  const destino = ruta.coords[ruta.ultima];
  const nuevo = { ...est };

  const dDestino = destino ? distanciaM(loc, destino) : null;
  nuevo.distDestinoM = dDestino;

  // Llegada: en línea recta (sirve aunque el GPS esté algo peor, p. ej. bajo tierra).
  // En la prueba, a 50 m y 13 m/s el bus aún tardaba 20 s en detenerse.
  const vel = loc.speed ?? null;
  const detenido = vel === null || vel < VEL_DETENIDO_MS;
  if (
    dDestino !== null &&
    prec <= PREC_MAX_LLEGADA_M &&
    (dDestino <= RADIO_LLEGADA_EN_MOVIMIENTO_M || (detenido && dDestino <= RADIO_LLEGADA_M))
  ) {
    if (nuevo.siguiente !== ruta.ultima) {
      nuevo.siguiente = ruta.ultima;
    }
    nuevo.estado = 'arrived';
    eventos.push({ tipo: 'llegada' });
    return { estado: nuevo, eventos };
  }

  if (prec > PREC_MAX_M) return { estado: nuevo, eventos };

  const p = avanceEnRuta(ruta, loc, nuevo.siguiente);
  if (!p || p.lateral > LATERAL_MAX_M) return { estado: nuevo, eventos };
  nuevo.avance = Math.max(nuevo.avance, p.avance);

  // Paradas intermedias pasadas (puede ser más de una: expresos, túneles).
  let sig = nuevo.siguiente;
  while (sig < ruta.ultima && nuevo.avance >= ruta.acumulada[sig] + MARGEN_PASADA_M) sig++;
  if (sig !== nuevo.siguiente) {
    nuevo.siguiente = sig;
    eventos.push({ tipo: 'proxima', indice: sig });
  }

  if (
    nuevo.siguiente === ruta.ultima &&
    nuevo.estado === 'in_route' &&
    ruta.acumulada[ruta.ultima] - nuevo.avance <= APROX_DESTINO_M
  ) {
    nuevo.estado = 'approaching';
    eventos.push({ tipo: 'aproximando' });
  }
  return { estado: nuevo, eventos };
};
