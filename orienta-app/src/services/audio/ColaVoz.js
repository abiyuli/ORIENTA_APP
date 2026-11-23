/**
 * Director de voz: UNA sola cola para todo lo que la app dice.
 *
 * Antes hablaban tres fuentes sin coordinarse (Kotlin con su TextToSpeech,
 * JS con expo-speech y ahora los avisos de visión del Raspberry). Ahora Kotlin
 * no habla (useAura lo inicializa con hablar=false) y todo pasa por aquí.
 *
 * Prioridades (menor número = más importante):
 *   P0 SEGURIDAD   camino obstruido, podotáctil obstruida.
 *                  Corta lo que suene. Si cortó una indicación (P1/P2), la
 *                  repite después.
 *   P1 NAVEGACION  giros, "llegaste", próxima parada, calibración.
 *                  Solo la corta P0. Una indicación nueva del mismo `grupo`
 *                  reemplaza a la que aún espera (no se acumulan giros viejos).
 *   P2 NORMAL      interfaz y confirmaciones (el letrero coincide o no).
 *                  Corta P3 y a otro P2 (gana el último, como antes).
 *   P3 INFO        letrero sin relación, personal ATU, "camino libre".
 *                  No corta a nadie; si espera más de CADUCA_INFO_MS, se descarta.
 *
 * Lógica pura (sin expo-speech): se prueba sin teléfono.
 */

export const PRIORIDAD = { SEGURIDAD: 0, NAVEGACION: 1, NORMAL: 2, INFO: 3 };

export const REPETIDO_MS = 8000;      // mismo texto dentro de este tiempo: se ignora
export const REPETIDO_SEGURIDAD_MS = 3000;
export const CADUCA_INFO_MS = 5000;

// ~90 ms por carácter a rate 0.85, con margen (por si el TTS no avisa que terminó).
export const duracionEstimadaMs = (texto) => 3000 + texto.length * 90;

/**
 * @param {object} io
 * @param {(texto:string, fin:()=>void)=>void} io.hablar  empieza a decir; llama fin() al terminar/cortarse
 * @param {()=>void} io.parar                             corta lo que suena
 * @param {(tipo:string, datos:object)=>void} [io.anotar] registro de campo
 */
export const crearColaVoz = ({
  hablar,
  parar,
  anotar = () => {},
  ahora = () => Date.now(),
  programar = (f, ms) => setTimeout(f, ms),
  cancelar = (id) => clearTimeout(id),
}) => {
  let cola = [];        // [{ texto, p, grupo, t }]
  let actual = null;
  let turno = 0;        // invalida callbacks de mensajes cortados
  let vigia = null;
  let ultimo = { texto: null, t: 0 };

  const insertar = (item, alFrente = false) => {
    if (item.grupo) cola = cola.filter((c) => c.grupo !== item.grupo);
    // Orden: prioridad y, dentro de la misma, llegada (o al frente si se repite).
    const i = cola.findIndex((c) => (alFrente ? c.p >= item.p : c.p > item.p));
    if (i < 0) cola.push(item);
    else cola.splice(i, 0, item);
  };

  const siguiente = () => {
    cancelar(vigia);
    if (actual) return;
    let item = cola.shift();
    while (item && item.p === PRIORIDAD.INFO && ahora() - item.t > CADUCA_INFO_MS) {
      anotar('voz_caducada', { texto: item.texto });
      item = cola.shift();
    }
    if (!item) return;
    actual = item;
    const miTurno = ++turno;
    const terminar = () => {
      if (miTurno !== turno) return;
      cancelar(vigia);
      actual = null;
      siguiente();
    };
    anotar('voz', item.p <= PRIORIDAD.NAVEGACION ? { texto: item.texto, p: item.p, critico: true } : { texto: item.texto, p: item.p });
    hablar(item.texto, terminar);
    vigia = programar(terminar, duracionEstimadaMs(item.texto));
  };

  const cortarActual = () => {
    turno += 1;
    cancelar(vigia);
    parar();
    const cortado = actual;
    actual = null;
    return cortado;
  };

  return {
    /**
     * @param {string} texto
     * @param {{prioridad?:number, grupo?:string}} [opts]
     * @returns {'ya'|'cola'|'repetido'|null}
     */
    decir(texto, { prioridad = PRIORIDAD.NORMAL, grupo = null } = {}) {
      if (!texto) return null;
      const p = prioridad;
      const t = ahora();
      const ventana = p === PRIORIDAD.SEGURIDAD ? REPETIDO_SEGURIDAD_MS : REPETIDO_MS;
      if (texto === ultimo.texto && t - ultimo.t < ventana) {
        anotar('voz_repetida', { texto });
        return 'repetido';
      }
      ultimo = { texto, t };
      const item = { texto, p, grupo, t };

      if (!actual) {
        if (p === PRIORIDAD.NORMAL) cola = cola.filter((c) => c.p < PRIORIDAD.NORMAL);
        insertar(item);
        siguiente();
        return actual === item ? 'ya' : 'cola';
      }

      const corta = p < actual.p || (p === PRIORIDAD.NORMAL && actual.p === PRIORIDAD.NORMAL);
      if (!corta) {
        insertar(item);
        anotar('voz_en_cola', { texto, p });
        return 'cola';
      }

      // Lo nuevo es más importante: se corta lo que suena.
      if (p === PRIORIDAD.NORMAL) cola = cola.filter((c) => c.p < PRIORIDAD.NORMAL);
      const cortado = cortarActual();
      const yaHayMasNueva = cortado?.grupo && cola.some((c) => c.grupo === cortado.grupo);
      if (cortado && cortado.p <= PRIORIDAD.NORMAL && p < cortado.p && !yaHayMasNueva) {
        // Una indicación cortada por algo más urgente se repite después.
        insertar({ ...cortado, t }, true);
        anotar('voz_cortada', { texto: cortado.texto, por: texto });
      }
      insertar(item, true);
      siguiente();
      return 'ya';
    },

    /** Corta todo y vacía la cola. */
    detener() {
      cola = [];
      cortarActual();
    },

    /** Olvida el último texto (para que se pueda repetir enseguida). */
    olvidarUltimo() {
      ultimo = { texto: null, t: 0 };
    },

    // Para pruebas y para la pantalla de registros.
    _estado: () => ({ actual: actual?.texto ?? null, cola: cola.map((c) => c.texto) }),
  };
};
