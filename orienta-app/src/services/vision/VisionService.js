/**
 * Conexión con la cámara al cuello (Raspberry Pi 5, "ORIENTA-PI") durante el
 * viaje. Usa el MISMO BLETestService que funcionó en la prueba Bluetooth
 * (NUS, MTU 247, saludo "HOLA"), no el BluetoothService viejo.
 *
 * - Se conecta solo; si no encuentra el Pi, reintenta en silencio.
 * - Si se pierde la conexión (o no llega nada en VIGIA_MS: el Pi manda un
 *   latido cada 3 s), avisa UNA vez y sigue reintentando.
 * - Quien escucha recibe cada mensaje ya parseado ({t:'letrero',…}).
 *
 * v2.0 — LA APP MANDA (arquitectura B): fijarModo({ modo, objetivo }) le dice
 * al Pi qué procesar (MensajesVision.MODOS) y cuál es el embarque de destino.
 *   - Se manda al conectar (también tras una reconexión: el Pi pudo reiniciarse).
 *   - El MODO se reenvía cada KEEPALIVE_MS (con un temporizador y, por si
 *     Android lo frena con la pantalla apagada, también al recibir el latido
 *     del Pi). Si el Pi deja de recibirlo, pasa solo a reposo.
 *   - Al soltar la cámara (salir del viaje) se manda MODO:reposo antes de
 *     desconectar.
 *
 * No habla por su cuenta: NavigationScreen decide qué decir (PoliticaVision).
 *
 * CÁMARA SIMULADA (pruebas sin el Pi, edición Calibración): activarSimulacion() deja de
 * buscar el Pi, se declara CONECTADO y simular(m) entrega mensajes con el formato del Pi
 * (CamaraSimulada.js) a los mismos oyentes. Las órdenes (MODO, LEER…) solo se registran.
 */
import BLETestService from '../bluetooth/BLETestService';
import { parsearMensaje, MODOS, ordenModo, ordenObjetivo } from './MensajesVision';
import RegistroCampo from '../registro/RegistroCampo';

export const REINTENTO_MS = 15000;
export const VIGIA_MS = 12000;
export const KEEPALIVE_MS = 10000;

export const ESTADO_VISION = {
  APAGADO: 'apagado',     // no se pidió
  BUSCANDO: 'buscando',   // escaneando / conectando
  CONECTADO: 'conectado',
  PERDIDO: 'perdido',     // estuvo conectado y se cortó; reintentando
  SIN_PI: 'sin_pi',       // nunca se encontró; reintentando en silencio
};

const crearVisionService = (ble = BLETestService) => {
  let estado = ESTADO_VISION.APAGADO;
  let usuarios = 0;
  let reintento = null;
  let vigia = null;
  let latidoApp = null;
  let estuvoConectado = false;
  const oyentesMensaje = new Set();
  const oyentesEstado = new Set();

  // Lo que la app quiere que haga el Pi, y lo último que se le mandó.
  const deseado = { modo: null, objetivo: null };
  let objetivoEnviado; // undefined = no se mandó en esta conexión
  let ultimoEnvioModo = 0;
  let modoPi = null;   // lo que el Pi confirmó ({"t":"modo"})
  let cadena = Promise.resolve(); // las escrituras BLE van de una en una
  let simulada = false;           // cámara simulada: sin BLE

  const cambiar = (nuevo) => {
    if (nuevo === estado) return;
    const previo = estado;
    estado = nuevo;
    RegistroCampo.anotar('vision_estado', { de: previo, a: nuevo });
    oyentesEstado.forEach((cb) => cb(nuevo, previo));
  };

  /** Escribe una orden al Pi (en cola). Devuelve true si se escribió. */
  const escribir = (orden) => {
    if (simulada) {
      RegistroCampo.anotar('vision_tx', { orden, simulado: true });
      return Promise.resolve(true);
    }
    const p = cadena.then(async () => {
      try {
        await ble.send(orden);
        RegistroCampo.anotar('vision_tx', { orden });
        return true;
      } catch (e) {
        RegistroCampo.anotar('vision_tx_error', { orden, motivo: String(e?.message ?? e).slice(0, 120) });
        return false;
      }
    });
    cadena = p.catch(() => false);
    return p;
  };

  /** Manda al Pi lo que falte: el objetivo si cambió y el modo (siempre = keepalive). */
  const sincronizar = () => {
    if (estado !== ESTADO_VISION.CONECTADO || !deseado.modo) return;
    if (deseado.objetivo !== objetivoEnviado) {
      objetivoEnviado = deseado.objetivo;
      escribir(ordenObjetivo(deseado.objetivo));
    }
    ultimoEnvioModo = Date.now();
    escribir(ordenModo(deseado.modo));
  };

  const pararLatidoApp = () => { clearInterval(latidoApp); latidoApp = null; };
  const armarLatidoApp = () => {
    pararLatidoApp();
    latidoApp = setInterval(sincronizar, KEEPALIVE_MS);
  };

  const armarVigia = () => {
    clearTimeout(vigia);
    vigia = setTimeout(() => {
      RegistroCampo.anotar('vision_mudo', { ms: VIGIA_MS });
      perdida();
      ble.disconnect().catch(() => {});
    }, VIGIA_MS);
  };

  const alRecibir = ({ text, direction }) => {
    if (direction !== 'rx') return;
    armarVigia();
    // El latido del Pi llega aunque los temporizadores de JS vayan lentos
    // (pantalla apagada): se aprovecha para reenviar el modo.
    if (deseado.modo && Date.now() - ultimoEnvioModo >= KEEPALIVE_MS) sincronizar();
    const m = parsearMensaje(text);
    if (!m) return; // latidos, ORIENTA_READY, ecos
    if (m.t === 'modo') {
      modoPi = m.modo ?? null;
      RegistroCampo.anotar('vision_modo_pi', { modo: m.modo, objetivo: m.objetivo ?? '' });
      return;
    }
    // En el registro "t" es la HORA: el tipo de mensaje va en "msj" (si no, la pisaría).
    const { t: msj, ...resto } = m;
    RegistroCampo.anotar('vision_rx', { msj, ...resto });
    oyentesMensaje.forEach((cb) => cb(m));
  };

  const programarReintento = () => {
    clearTimeout(reintento);
    if (usuarios > 0) reintento = setTimeout(intentar, REINTENTO_MS);
  };

  function perdida() {
    clearTimeout(vigia);
    pararLatidoApp();
    objetivoEnviado = undefined;
    modoPi = null;
    if (usuarios === 0) return;
    cambiar(estuvoConectado ? ESTADO_VISION.PERDIDO : ESTADO_VISION.SIN_PI);
    programarReintento();
  }

  async function intentar() {
    if (simulada || usuarios === 0 || estado === ESTADO_VISION.CONECTADO) return;
    const previo = estado;
    if (previo === ESTADO_VISION.APAGADO) cambiar(ESTADO_VISION.BUSCANDO);
    try {
      const dispositivo = await ble.scan(() => {});
      if (usuarios === 0 || simulada) return;
      await ble.connect(dispositivo, alRecibir, { onDesconexion: perdida });
      if (usuarios === 0 || simulada) { ble.disconnect().catch(() => {}); return; }
      estuvoConectado = true;
      objetivoEnviado = undefined;
      armarVigia();
      cambiar(ESTADO_VISION.CONECTADO);
      sincronizar();     // el Pi pudo reiniciarse: se le repite qué hacer
      armarLatidoApp();
    } catch (e) {
      RegistroCampo.anotar('vision_intento_fallido', { motivo: String(e?.message ?? e).slice(0, 120) });
      if (usuarios === 0) return;
      if (previo === ESTADO_VISION.APAGADO || previo === ESTADO_VISION.BUSCANDO) cambiar(ESTADO_VISION.SIN_PI);
      programarReintento();
    }
  }

  return {
    estado: () => estado,
    /** Modo que el Pi confirmó (null si aún no). */
    modoPi: () => modoPi,

    /** Empieza a usar la cámara. Devuelve la función para soltarla. */
    usar() {
      usuarios += 1;
      if (usuarios === 1) {
        estuvoConectado = false;
        if (simulada) cambiar(ESTADO_VISION.CONECTADO);
        else intentar();
      }
      let soltado = false;
      return () => {
        if (soltado) return;
        soltado = true;
        usuarios = Math.max(0, usuarios - 1);
        if (usuarios === 0) {
          clearTimeout(reintento);
          clearTimeout(vigia);
          pararLatidoApp();
          // Fuera del viaje el Pi descansa (ahorra batería) antes de cortar.
          const avisarReposo = estado === ESTADO_VISION.CONECTADO && deseado.modo !== null;
          deseado.modo = null;
          deseado.objetivo = null;
          objetivoEnviado = undefined;
          modoPi = null;
          if (avisarReposo) {
            escribir(ordenModo(MODOS.REPOSO)).finally(() => {
              if (usuarios === 0 && !simulada) ble.disconnect().catch(() => {});
            });
          } else if (!simulada) {
            ble.disconnect().catch(() => {});
          }
          cambiar(ESTADO_VISION.APAGADO);
        }
      };
    },

    /**
     * Qué debe procesar el Pi. Idempotente: se puede llamar en cada render.
     * @param {{ modo: string, objetivo?: string|null }} p  modo de MODOS; objetivo = id del embarque
     */
    fijarModo({ modo, objetivo = null }) {
      const cambio = modo !== deseado.modo || (objetivo ?? null) !== deseado.objetivo;
      deseado.modo = modo;
      deseado.objetivo = objetivo ?? null;
      if (cambio) {
        RegistroCampo.anotar('vision_modo', { modo, objetivo: deseado.objetivo });
        sincronizar();
      }
    },

    /** Orden al Pi: 'LEER' | 'PERSONAL' | 'ESTADO'. false si no hay conexión. */
    async enviar(orden) {
      if (estado !== ESTADO_VISION.CONECTADO) return false;
      return escribir(orden);
    },

    alMensaje(cb) { oyentesMensaje.add(cb); return () => oyentesMensaje.delete(cb); },

    // ── Cámara simulada (pruebas sin el Pi) ──────────────────────────────────
    /** true si la cámara está simulada. */
    simulada: () => simulada,

    /** Deja de buscar el Pi y se declara conectada; los mensajes llegan con simular(). */
    activarSimulacion() {
      if (simulada) return;
      simulada = true;
      clearTimeout(reintento);
      clearTimeout(vigia);
      pararLatidoApp();
      ble.disconnect().catch(() => {});
      objetivoEnviado = undefined;
      RegistroCampo.anotar('vision_simulada', { activa: true });
      if (usuarios > 0) cambiar(ESTADO_VISION.CONECTADO);
    },

    /** Vuelve a la cámara real: si alguien la usa, la busca de nuevo. */
    desactivarSimulacion() {
      if (!simulada) return;
      simulada = false;
      modoPi = null;
      RegistroCampo.anotar('vision_simulada', { activa: false });
      if (usuarios > 0) {
        estuvoConectado = false;
        cambiar(ESTADO_VISION.BUSCANDO);
        intentar();
      }
    },

    /**
     * Entrega un mensaje simulado ({t:'letrero',…}) como si viniera del Pi.
     * @returns {boolean} false si la simulación no está activa o no hay quien escuche.
     */
    simular(m) {
      if (!simulada || !m || typeof m.t !== 'string' || usuarios === 0) return false;
      const { t: msj, ...resto } = m;
      RegistroCampo.anotar('vision_rx', { msj, ...resto });
      if (m.t === 'modo') { modoPi = m.modo ?? null; return true; }
      oyentesMensaje.forEach((cb) => cb(m));
      return true;
    },
    alCambiarEstado(cb) { oyentesEstado.add(cb); return () => oyentesEstado.delete(cb); },
  };
};

export { crearVisionService };
export const VisionService = crearVisionService();
export default VisionService;
