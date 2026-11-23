/**
 * Qué decir de cada aviso de visión DURANTE EL VIAJE, según en qué parte
 * del viaje está la persona. (MensajesVision.interpretar es la versión simple
 * que usa la pantalla de prueba Bluetooth.)
 *
 * Fases:
 *   'caminando'  hacia la estación (o al bajar del bus)
 *   'estacion'   guía AURA de la entrada al andén
 *   'anden'      AURA dijo "llegaste"
 *   'bus'        va en el bus (velocidad): la visión se calla
 *
 * El paso clave: el LETRERO CONFIRMA EL ANDÉN. Si el OCR lee el embarque de
 * destino ("Embarque Norte 1") y la guía está cerca, es un "Estoy aquí"
 * automático (corrige la deriva). Si lee otro embarque, avisa.
 *
 * v2.0: además el Pi solo manda lo que la fase necesita (MODO: la app manda),
 * y el letrero trae el id del punto del mapa (`punto`) para comparar sin errores.
 *
 * Lógica pura: se prueba sin teléfono.
 */
import { PRIORIDAD } from '../audio/ColaVoz';
import { normalizar, estacionPorNombre } from '../routing/RoutePlanner';

const LADO = { izq: 'a tu izquierda', der: 'a tu derecha', frente: 'al frente' };
const lado = (dir) => LADO[dir] ?? '';
const conLado = (inicio, dir) => (lado(dir) ? `${inicio} ${lado(dir)}` : inicio);

// A cuántos metros (según AURA) del andén un letrero coincidente corrige la posición.
export const RADIO_CONFIRMAR_M = 15;

/**
 * "Embarque Norte 1 (Línea A)" → { sentido: 'norte', num: '1' }
 * "EMBARQUE SUR"               → { sentido: 'sur',   num: null }
 * "Salida Av. Túpac Amaru"     → { sentido: null,    num: null }
 */
export const idEmbarque = (texto = '') => {
  const t = normalizar(String(texto).split('(')[0]);
  const m = /\b(norte|sur)\s*(\d{1,2})?\b/.exec(t);
  return { sentido: m?.[1] ?? null, num: m?.[2] ?? null };
};

/**
 * Compara lo que leyó el OCR con el embarque al que vamos.
 * @returns {'coincide'|'mismo_sentido'|'otro_embarque'|'sin_relacion'}
 */
export const compararConAnden = (textoLetrero, nombreAnden) => {
  const leido = idEmbarque(textoLetrero);
  const buscado = idEmbarque(nombreAnden);
  if (!leido.sentido || !buscado.sentido) return 'sin_relacion';
  if (leido.sentido !== buscado.sentido) return 'otro_embarque';
  if (leido.num == null || buscado.num == null) return 'mismo_sentido';
  return leido.num === buscado.num ? 'coincide' : 'otro_embarque';
};

/**
 * v2.0: el Pi ya reconoce el punto del mapa (mismo aura_mapas.json que la app)
 * y manda su id en `m.punto`. Comparar ids es más seguro que comparar textos
 * ("Embarque Sur 3 Hacia Lima" vs "Embarque sur 3 (5 8 9)"). Sin `punto`, se
 * compara el texto como antes.
 * @returns {'coincide'|'mismo_sentido'|'otro_embarque'|'sin_relacion'}
 */
export const compararLetrero = (m, anden) => {
  if (!anden) return 'sin_relacion';
  if (m?.punto && anden.id) {
    if (m.punto === anden.id || m.coincide === true) return 'coincide';
    // Otra PUERTA del mismo embarque ("Embarque Norte 1 (Línea A), puerta 2"): es tu embarque.
    if (compararConAnden(m.nombre, anden.nombre) === 'coincide') return 'coincide';
    // Otro punto del mapa: si es un embarque, es otro embarque; si no ("Puerta"), no tiene relación.
    return idEmbarque(m.nombre).sentido ? 'otro_embarque' : 'sin_relacion';
  }
  return compararConAnden(m?.texto, anden.nombre);
};

/** "Embarque Norte 1 (Línea A)" → "Embarque Norte 1" (lo que se dice). */
const nombreCorto = (nombre = '') => String(nombre).split('(')[0].trim();

/**
 * @param {object|null} m  mensaje ya parseado (MensajesVision.parsearMensaje)
 * @param {object} ctx
 * @param {'caminando'|'estacion'|'anden'|'bus'} ctx.fase
 * @param {{id:string,nombre:string}|null} [ctx.anden]   embarque de destino
 * @param {number|null} [ctx.restanteM]  metros que faltan según AURA
 * @param {boolean} [ctx.pidio]          la persona pidió LEER / PERSONAL hace poco
 * @param {boolean} [ctx.necesitaAyuda]  AURA dijo desvío o pidió asistencia hace poco
 * @param {boolean} [ctx.yaConfirmado]   el letrero ya confirmó el andén en esta guía
 * @param {Set<string>} [ctx.estacionesDichas]  estaciones cuyo letrero ("Estación UNI") ya se dijo en este viaje
 * @returns {{ texto:string|null, prioridad:number, vibracion:string|null, confirmar?:string } | null}
 */
export const decidir = (m, ctx = {}) => {
  if (!m) return null;
  const { fase = 'caminando', anden = null, restanteM = null, pidio = false, necesitaAyuda = false, yaConfirmado = false, estacionesDichas = null } = ctx;

  // En el bus la visión se calla (salvo lo que la persona pida).
  if (fase === 'bus' && !pidio) return null;

  switch (m.t) {
    case 'camino':
      if (m.estado === 'obstruido') {
        const causas = Array.isArray(m.causas) && m.causas.length ? `: ${m.causas.join(' y ')}` : '';
        return { texto: `Cuidado, camino obstruido al frente${causas}. Detente.`, prioridad: PRIORIDAD.SEGURIDAD, vibracion: 'heavy' };
      }
      // "Camino libre" solo vibra: no interrumpe las indicaciones.
      if (m.estado === 'libre') return { texto: null, prioridad: PRIORIDAD.INFO, vibracion: 'light' };
      return null;

    case 'podotactil':
      if (m.estado === 'obstruido') {
        return { texto: `${conLado('La vía podotáctil está obstruida', m.dir)}.`, prioridad: PRIORIDAD.SEGURIDAD, vibracion: 'heavy' };
      }
      if (m.estado === 'libre' && (fase === 'estacion' || fase === 'anden' || pidio)) {
        // En el andén, la podotáctil marca el borde.
        const texto = fase === 'anden' ? `${conLado('Vía podotáctil', m.dir)}. Es el borde del andén.` : `${conLado('Vía podotáctil', m.dir)}.`;
        return { texto, prioridad: fase === 'anden' ? PRIORIDAD.NORMAL : PRIORIDAD.INFO, vibracion: null };
      }
      return null;

    case 'personal':
      if (m.visible === false) {
        return pidio ? { texto: 'No veo personal de la ATU cerca.', prioridad: PRIORIDAD.NORMAL, vibracion: null } : null;
      }
      if (necesitaAyuda) {
        return { texto: `Hay personal de la ATU ${lado(m.dir) || 'cerca'}. Puedes pedirle ayuda.`, prioridad: PRIORIDAD.NORMAL, vibracion: 'medium' };
      }
      // El personal ATU solo se informa tras un desvío o si la persona lo pidió.
      if (!pidio) return null;
      return { texto: `Personal de la ATU ${lado(m.dir) || 'cerca'}.`, prioridad: PRIORIDAD.NORMAL, vibracion: 'medium' };

    case 'letrero': {
      const texto = String(m.texto ?? '').trim();
      if (!texto) return pidio ? { texto: 'No veo ningún letrero.', prioridad: PRIORIDAD.NORMAL, vibracion: null } : null;
      const confiable = m.confiable !== false;
      const general = {
        texto: confiable ? `${conLado('Letrero', m.dir)}: ${texto}.` : `${conLado('Letrero', m.dir)}, parece decir: ${texto}.`,
        prioridad: pidio ? PRIORIDAD.NORMAL : PRIORIDAD.INFO,
        vibracion: 'light',
      };
      // Letrero con el NOMBRE DE LA ESTACIÓN ("UNI", "Estación UNI"): se dice UNA vez por
      // viaje (confirma que llegaste a la estación correcta); después solo se registra.
      // Una palabra suelta ("ESTACIÓN", "METROPOLITANO") no dice nada útil: solo se registra.
      if (!pidio && /^(estacion|terminal|metropolitano|atu)$/.test(normalizar(texto))) {
        return { texto: null, prioridad: PRIORIDAD.INFO, vibracion: null, estacion: 'generico' };
      }
      const estacion = !m.punto && !idEmbarque(texto).sentido ? estacionPorNombre(texto) : null;
      if (estacion) {
        if (pidio) return { ...general, estacion: estacion.id };
        if (estacionesDichas?.has(estacion.id)) return { texto: null, prioridad: PRIORIDAD.INFO, vibracion: null, estacion: estacion.id };
        return { ...general, estacion: estacion.id };
      }
      if (!anden || (fase !== 'estacion' && fase !== 'anden')) return general;

      const destino = nombreCorto(anden.nombre);
      switch (compararLetrero(m, anden)) {
        case 'coincide':
          if (!confiable) {
            return { texto: `${conLado('Letrero', m.dir)}, parece decir: ${texto}. Podría ser tu embarque.`, prioridad: PRIORIDAD.NORMAL, vibracion: 'light' };
          }
          if (!yaConfirmado && (fase === 'anden' || (restanteM != null && restanteM <= RADIO_CONFIRMAR_M))) {
            return { texto: `Confirmado: estás en ${destino}.`, prioridad: PRIORIDAD.NORMAL, vibracion: 'doublePulse', confirmar: anden.id };
          }
          if (yaConfirmado && !pidio) return null; // ya se dijo
          return { texto: `${conLado('Veo el letrero de tu embarque', m.dir)}: ${destino}.`, prioridad: PRIORIDAD.NORMAL, vibracion: 'light' };
        case 'mismo_sentido':
          return { texto: `${conLado('Letrero', m.dir)}: ${texto}. Vas bien, tu embarque es ${destino}.`, prioridad: PRIORIDAD.NORMAL, vibracion: 'light' };
        case 'otro_embarque': {
          // Con punto del mapa se dice su nombre corto ("Embarque Sur 3"), no la frase leída entera.
          const leido = m.punto && m.nombre ? nombreCorto(m.nombre) : texto;
          return confiable
            ? { texto: `Este letrero dice ${leido}. Tu embarque es ${destino}.`, prioridad: PRIORIDAD.NORMAL, vibracion: 'medium' }
            : { ...general, texto: `${general.texto} Tu embarque es ${destino}.` };
        }
        default:
          return general;
      }
    }

    default:
      return null;
  }
};
