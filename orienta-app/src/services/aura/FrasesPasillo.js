/**
 * Frases de la guía interior pensadas para un PASILLO (Estación UNI: un solo pasillo con
 * los embarques a los lados). Reemplazan el texto que arma Kotlin (GeneradorIndicaciones)
 * antes de decirlo o mostrarlo, a partir de los datos de la indicación.
 *
 * Problemas de las frases originales (prueba de campo de nov/2026):
 *   - la primera indicación sale de la BRÚJULA del celular ("Gira a tu derecha (a las 3)"),
 *     y dentro de la estación la estructura metálica la desvía: en un pasillo recto no
 *     tiene sentido girar al empezar;
 *   - "a las 3 / a las 9" (reloj) y "hacia el norte / sur" (puntos cardinales del mapa,
 *     que también vienen de la brújula al grabarlo) confunden;
 *   - los nodos internos del pasillo ("Pasillo 3") no son lugares que la persona conozca;
 *   - las curvitas del mapa grabado a pasos (giros "ligeros") no son giros reales.
 *
 * Reglas:
 *   - al empezar: "Camina de frente por el pasillo central. Tu embarque, X, está a unos N metros, a tu izquierda.";
 *   - seguir recto o giro ligero: NO se dice (la tarjeta muestra "Sigue de frente por el pasillo central");
 *   - el ramal corto final hacia la puerta: "Tu embarque está a tu izquierda: X.";
 *   - otros giros reales: "Gira a tu derecha y camina N metros." (sin reloj ni cardinal);
 *   - nunca se nombra un nodo interno.
 * Izquierda/derecha salen de la FORMA del mapa (hacia dónde se dobla respecto de por
 * dónde se venía), no de la brújula.
 *
 * DOS MODOS, según la ruta (modoRuta):
 *   'pasillo' (UNI): solo hay pasillo recto + ramal corto a la puerta → frases de arriba.
 *   'giros'   (Central: giros grandes, escaleras): se mantiene el RELOJ, que es más preciso
 *             para un giro grande: "Gira a tu derecha (a las 3) y camina 12 metros hasta…",
 *             "Da media vuelta por tu derecha (giro a las 6)…". Se quitan igual los puntos
 *             cardinales y los nodos internos.
 * La media vuelta lleva siempre "(giro a las 6)" en los dos modos.
 *
 * Lógica pura: se prueba sin teléfono.
 */

// Un giro hacia un destino a menos de esto (metros) es el "ramal" de la puerta.
export const RAMAL_MAX_M = 4;

const RECTOS = new Set(['SEGUIR_RECTO', 'GIRO_LIGERO_DERECHA', 'GIRO_LIGERO_IZQUIERDA']);
const GIROS = new Set(['GIRO_DERECHA', 'GIRO_IZQUIERDA', 'GIRO_CERRADO_DERECHA', 'GIRO_CERRADO_IZQUIERDA']);
const CARDINALES = '(?:norte|sur|este|oeste|noreste|noroeste|sureste|suroeste|nordeste|sudeste|sudoeste)';

/** Nodo del pasillo creado por preparar_mapa.py ("Pasillo 3"): no se nombra. */
export const esInterno = (nombre = '') => /^\s*(pasillo\s*\d+|inicio)\s*$/i.test(String(nombre));

/**
 * Nombre de un punto tal como se le dice a la persona. Los nodos internos ("Pasillo 3",
 * "Inicio") no son lugares que conozca: en la UNI hay UN solo pasillo, el central.
 *   "Pasillo 3" (frenteA = Embarque Sur 1) → "el pasillo central, frente a Embarque Sur 1"
 *   "Inicio"                               → "el inicio del pasillo central"
 * @param {{id,nombre,interno?,frenteA?}} punto
 * @param {Array} [puntos]  puntos de la zona (para leer frenteA y el nombre de la puerta)
 */
export const nombreParaPersona = (punto, puntos = null) => {
  if (!punto) return '';
  const completo = (Array.isArray(puntos) && puntos.find((p) => p.id === punto.id)) || punto;
  const nombre = completo.nombre ?? '';
  if (!completo.interno && !esInterno(nombre)) return nombreDicho(nombre);
  if (/^\s*inicio\b/i.test(nombre)) return 'el inicio del pasillo central';
  const puerta = completo.frenteA && Array.isArray(puntos) ? puntos.find((p) => p.id === completo.frenteA) : null;
  return puerta ? `el pasillo central, frente a ${nombreDicho(puerta.nombre)}` : 'el pasillo central';
};

/** "Embarque Norte 3 (5, 8), puerta 1" → "Embarque Norte 3, puerta 1" */
export const nombreDicho = (nombre = '') =>
  String(nombre).replace(/\s*\([^)]*\)/g, '').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim();

const metros = (m) => {
  const n = Math.max(1, Math.round(Number(m) || 0));
  return n === 1 ? '1 metro' : `${n} metros`;
};

const ladoDeGiro = (ind) => {
  if (/DERECHA/.test(ind?.tipo ?? '')) return 'derecha';
  if (/IZQUIERDA/.test(ind?.tipo ?? '')) return 'izquierda';
  return null;
};

/** Quita reloj (salvo conReloj), cardinales y nodos internos de una frase de Kotlin. */
export const limpiarTexto = (texto = '', { conReloj = false } = {}) =>
  String(texto)
    .replace(/\s*\(a las \d{1,2}\)/gi, (r) => (conReloj ? r.replace('(a las', '\u0000') : ''))
    .replace(new RegExp(`\\s+hacia el ${CARDINALES}\\b`, 'gi'), '')
    .replace(/\s+hasta pasillo \d+\b/gi, '')
    .replace(/\s*\([^)]*\)/g, (p) => (/\d|l[ií]nea/i.test(p) ? '' : p)) // "(5, 8)", "(Línea A)"
    .replace(/\u0000/g, '(a las')
    .replace(/\s+([.,:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();

/**
 * El ramal final de la ruta: el último giro real antes de la llegada, si es corto.
 * @returns {{ lado:'izquierda'|'derecha', ind } | null}
 */
export const ramalFinal = (ruta) => {
  const inds = (ruta?.indicaciones ?? []).filter((i) => i.tipo !== 'LLEGADA');
  const ult = inds[inds.length - 1];
  if (!ult || inds.length < 2 || !GIROS.has(ult.tipo) || !(ult.distanciaM <= RAMAL_MAX_M)) return null;
  return { lado: ladoDeGiro(ult), ind: ult };
};

const esRamal = (ind, ruta) => {
  const r = ramalFinal(ruta);
  if (r) return r.ind.orden === ind.orden;
  // Sin la ruta: un giro corto cuyo destino no es interno.
  return GIROS.has(ind.tipo) && ind.distanciaM <= RAMAL_MAX_M && !esInterno(ind.haciaNombre);
};

/**
 * 'pasillo' si la ruta es pasillo recto + (como mucho) el ramal final, sin escaleras;
 * 'giros' si tiene giros grandes o cambios de piso. Sin ruta: 'giros' (da más información).
 */
export const modoRuta = (ruta) => {
  const inds = ruta?.indicaciones;
  if (!Array.isArray(inds) || !inds.length) return 'giros';
  const ramal = ramalFinal(ruta);
  const fuerte = inds.some((i) =>
    i.tipo === 'SUBIR' || i.tipo === 'BAJAR' || i.tipo === 'MEDIA_VUELTA' ||
    (i.orden > 0 && GIROS.has(i.tipo) && !(ramal && ramal.ind.orden === i.orden)));
  return fuerte ? 'giros' : 'pasillo';
};

const relojDe = (ind) => (ind?.reloj ? ` (a las ${ind.reloj})` : '');
const haciaDe = (ind) => (ind?.haciaNombre && !esInterno(ind.haciaNombre) ? ` hasta ${nombreDicho(ind.haciaNombre)}` : '');

const fraseMediaVuelta = (ind) => {
  const g = Number(ind?.giroGrados);
  const por = Number.isFinite(g) && Math.abs(g) >= 1 ? (g > 0 ? ' por tu derecha' : ' por tu izquierda') : '';
  return `Da media vuelta${por} (giro a las 6) y camina ${metros(ind.distanciaM)}${haciaDe(ind)}.`;
};

/** Modo 'giros' (Central): reloj + lado, sin cardinales ni nodos internos. */
const fraseConGiros = (ind, { ruta, destino }) => {
  const tipo = ind.tipo;
  const lado = ladoDeGiro(ind);
  if (tipo === 'MEDIA_VUELTA') return fraseMediaVuelta(ind);
  if (GIROS.has(tipo) && destino && esRamal(ind, ruta)) {
    return `Gira a tu ${lado}${relojDe(ind)}: ahí está ${quien(destino).replace('Tu', 'tu')}, ${destino}.`;
  }
  if (GIROS.has(tipo)) {
    const como = /CERRADO/.test(tipo) ? 'bruscamente ' : '';
    return `Gira ${como}a tu ${lado}${relojDe(ind)} y camina ${metros(ind.distanciaM)}${haciaDe(ind)}.`;
  }
  if (tipo === 'GIRO_LIGERO_DERECHA' || tipo === 'GIRO_LIGERO_IZQUIERDA') {
    return `Gira ligeramente a tu ${lado}${relojDe(ind)} y camina ${metros(ind.distanciaM)}${haciaDe(ind)}.`;
  }
  if (tipo === 'SEGUIR_RECTO') return `Sigue de frente ${metros(ind.distanciaM)}${haciaDe(ind)}.`;
  if (tipo === 'LLEGADA') return destino ? `Llegaste a ${destino}.` : limpiarTexto(ind.texto);
  return limpiarTexto(ind.texto, { conReloj: true }); // INICIO, SUBIR, BAJAR: el texto de Kotlin con reloj
};

const destinoDe = (ruta, ind) => {
  const n = ruta?.destino?.nombre ?? (!esInterno(ind?.haciaNombre) ? ind?.haciaNombre : null);
  return n ? nombreDicho(n) : null;
};

const quien = (destino) => (/embarque|and[eé]n/i.test(destino) ? 'Tu embarque' : 'Tu destino');

const frasePartida = (ruta, { recalculada = false, restanteM = null } = {}) => {
  const destino = destinoDe(ruta, ruta?.indicaciones?.[0]);
  const total = Number.isFinite(restanteM) ? restanteM : ruta?.distanciaTotalM;
  const ramal = ramalFinal(ruta);
  const lado = ramal?.lado ? `, a tu ${ramal.lado}` : '';
  const cuanto = Number.isFinite(total) ? ` está a unos ${metros(total)}${lado}` : lado ? ` está${lado}` : '';
  const embarque = destino ? `${quien(destino)}, ${destino},${cuanto}.` : '';
  if (recalculada) return `Ruta recalculada. ${embarque || 'Sigue por el pasillo central.'}`.trim();
  return `Camina de frente por el pasillo central. ${embarque}`.trim();
};

/**
 * Frase para una indicación.
 * @param {object} ind  Indicacion de Kotlin (tipo, distanciaM, haciaNombre, texto, orden)
 * @param {object} [ctx]
 * @param {object} [ctx.ruta]        RutaCalculada vigente (para el destino y el ramal)
 * @param {number} [ctx.restanteM]   metros que faltan (tarjeta)
 * @param {boolean} [ctx.tarjeta]    true = para mostrar/repetir (nunca null si hay indicación)
 * @returns {string|null} null = no decir nada
 */
export const fraseIndicacion = (ind, { ruta = null, restanteM = null, tarjeta = false } = {}) => {
  if (!ind) return null;
  const tipo = ind.tipo;
  const destino = destinoDe(ruta, ind);
  if (modoRuta(ruta) === 'giros') return fraseConGiros(ind, { ruta, destino });

  if (tipo === 'INICIO') {
    if (ruta) return frasePartida(ruta, { restanteM: tarjeta ? restanteM : null });
    return `Camina de frente por el pasillo central${destino ? ` hasta ${destino}` : ''}.`;
  }
  if (RECTOS.has(tipo)) {
    if (!tarjeta) return null; // curvitas del mapa grabado: no son giros
    const falta = Number.isFinite(restanteM) && restanteM >= 1 ? ` Faltan ${metros(restanteM)}.` : '';
    return `Sigue de frente por el pasillo central.${falta}`;
  }
  if (GIROS.has(tipo)) {
    const lado = ladoDeGiro(ind);
    if (destino && esRamal(ind, ruta)) return `${quien(destino)} está a tu ${lado}: ${destino}.`;
    const cerrado = /CERRADO/.test(tipo) ? ', casi hacia atrás,' : '';
    return `Gira a tu ${lado}${cerrado} y camina ${metros(ind.distanciaM)}.`;
  }
  if (tipo === 'MEDIA_VUELTA') return fraseMediaVuelta(ind);
  if (tipo === 'LLEGADA') return destino ? `Llegaste a ${destino}.` : limpiarTexto(ind.texto);
  return limpiarTexto(ind.texto); // SUBIR / BAJAR y lo que venga
};

/**
 * Frase para un EventoAura de la guía interior.
 * @param {object} ev
 * @param {object} [ctx]  { ruta } ruta vigente (para los avisos)
 * @returns {string|null} null = no decir nada
 */
export const fraseEvento = (ev, { ruta = null } = {}) => {
  if (!ev) return null;
  switch (ev.evento) {
    case 'ruta_iniciada':
      if (ev.ruta && modoRuta(ev.ruta) === 'pasillo') return frasePartida(ev.ruta);
      return ev.ruta?.indicaciones?.[0] ? fraseIndicacion(ev.ruta.indicaciones[0], { ruta: ev.ruta }) : limpiarTexto(ev.texto, { conReloj: true });
    case 'ruta_recalculada':
      if (ev.ruta && modoRuta(ev.ruta) === 'pasillo') return frasePartida(ev.ruta, { recalculada: true });
      return `Ruta recalculada. ${ev.ruta?.indicaciones?.[0] ? fraseIndicacion(ev.ruta.indicaciones[0], { ruta: ev.ruta }) : limpiarTexto(String(ev.texto ?? '').replace(/^Ruta recalculada\.\s*/, ''), { conReloj: true })}`.trim();
    case 'aviso': return ev.indicacion ? fraseIndicacion(ev.indicacion, { ruta }) : limpiarTexto(ev.texto);
    case 'llegada': {
      const n = ev.destino?.nombre ?? ruta?.destino?.nombre;
      return n ? `Llegaste a ${nombreDicho(n)}.` : limpiarTexto(ev.texto);
    }
    // Desvío: el texto del núcleo (con campo: «Te alejaste del camino. Gira a la derecha.»),
    // sin reloj ni cardinales.
    case 'desvio': return ev.texto ? limpiarTexto(ev.texto) || null : null;
    default: return ev.texto ?? null; // exterior, piso…: tal cual
  }
};

/** Tarjeta / "repetir": siempre algo que mostrar mientras hay indicación. */
export const fraseTarjeta = (interior, { conFalta = true } = {}) => {
  const ind = interior?.siguienteIndicacion;
  if (!ind) return null;
  return fraseIndicacion(ind, { ruta: interior?.ruta ?? null, restanteM: conFalta ? interior?.restanteM ?? null : null, tarjeta: true });
};

export default { fraseIndicacion, fraseEvento, fraseTarjeta, limpiarTexto, nombreDicho, ramalFinal, modoRuta, nombreParaPersona };
