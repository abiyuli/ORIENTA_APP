/**
 * Flecha de la guía interior (app de calibración): hacia dónde girar, respecto de
 * hacia dónde camina la persona ahora.
 *
 *   rumbo objetivo: el «rumbo sugerido» de la guía por campo (mapa con anchos: el que
 *                   más acerca al destino por el área caminable) o, si no hay, el rumbo
 *                   desde la posición hasta el siguiente punto de la ruta (a ≥ ADELANTE_M).
 *   rumbo actual:   el del motor inercial (con el que se proyectan los pasos).
 *   giro = objetivo − actual, en (−180, 180]: + derecha, − izquierda.
 *
 * Mismo convenio que el núcleo: x = este, y = norte, rumbo 0 = norte, crece a la derecha.
 * Lógica pura: se prueba sin teléfono.
 */

export const ADELANTE_M = 1.5;

const finito = (v) => typeof v === 'number' && Number.isFinite(v);

/** Ángulo en (−180, 180]. */
export const normalizar = (g) => {
  let a = ((g % 360) + 360) % 360;
  if (a > 180) a -= 360;
  return a;
};

/** Rumbo de (x1,y1) a (x2,y2): 0 = norte (+y), 90 = este (+x). */
export const rumboEntre = (x1, y1, x2, y2) => ((Math.atan2(x2 - x1, y2 - y1) * 180) / Math.PI + 360) % 360;

/** Siguiente punto de la ruta a más de ADELANTE_M del progreso actual (o el destino). */
export const siguientePunto = (ruta, progresoM = 0) => {
  const pts = ruta?.puntos;
  if (!Array.isArray(pts) || pts.length === 0) return null;
  let acumulado = 0;
  for (let i = 1; i < pts.length; i++) {
    acumulado += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (acumulado > (progresoM ?? 0) + ADELANTE_M) return { punto: pts[i], faltaM: acumulado - (progresoM ?? 0) };
  }
  return { punto: pts[pts.length - 1], faltaM: 0 };
};

/** Frase corta para el giro. */
export const fraseGiro = (giro) => {
  const a = Math.abs(giro);
  const lado = giro > 0 ? 'derecha' : 'izquierda';
  if (a < 20) return 'Sigue de frente';
  if (a < 60) return `Gira un poco a la ${lado}`;
  if (a < 135) return `Gira a la ${lado}`;
  return 'Da media vuelta';
};

/**
 * @param {object} interior  estado.interior de AURA
 * @returns {{giro:number, objetivo:number, actual:number, fuente:'campo'|'ruta', texto:string,
 *            hacia:string|null, faltaM:number|null}|null}  null = no hay con qué calcular
 */
export const calcularFlecha = (interior) => {
  if (!interior?.navegando || interior.llegada) return null;
  const actual = interior.inercial?.rumbo;
  if (!finito(actual)) return null;
  const x = finito(interior.xEnRuta) ? interior.xEnRuta : interior.inercial?.x;
  const y = finito(interior.yEnRuta) ? interior.yEnRuta : interior.inercial?.y;
  const sig = siguientePunto(interior.ruta, interior.progresoM);
  let objetivo = null;
  let fuente = null;
  if (finito(interior.rumboSugerido)) {
    objetivo = ((interior.rumboSugerido % 360) + 360) % 360;
    fuente = 'campo';
  } else if (sig && finito(x) && finito(y) && Math.hypot(sig.punto.x - x, sig.punto.y - y) > 0.3) {
    objetivo = rumboEntre(x, y, sig.punto.x, sig.punto.y);
    fuente = 'ruta';
  }
  if (objetivo == null) return null;
  const giro = normalizar(objetivo - actual);
  const nombre = sig?.punto?.nombre;
  const hacia = nombre && !/^\s*(pasillo\s*\w*\s*\d*|inicio)\s*$/i.test(nombre) && !sig.punto.interno ? nombre : null;
  return {
    giro,
    objetivo,
    actual: ((actual % 360) + 360) % 360,
    fuente,
    texto: fraseGiro(giro),
    hacia,
    faltaM: finito(interior.restanteM) ? interior.restanteM : sig?.faltaM ?? null,
  };
};

export default { calcularFlecha, fraseGiro, normalizar, rumboEntre, siguientePunto };
