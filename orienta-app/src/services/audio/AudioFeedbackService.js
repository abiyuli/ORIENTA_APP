import * as Speech from 'expo-speech';
import { AccessibilityInfo } from 'react-native';
import RegistroCampo from '../registro/RegistroCampo';
import RegistroSensores from '../registro/RegistroSensores';
import { crearColaVoz, PRIORIDAD } from './ColaVoz';

export { PRIORIDAD };

// ¿Está TalkBack encendido? Se mantiene al día con el evento del sistema.
let lectorActivo = false;
try {
  AccessibilityInfo.isScreenReaderEnabled?.().then((v) => { lectorActivo = !!v; }).catch(() => {});
  AccessibilityInfo.addEventListener?.('screenReaderChanged', (v) => { lectorActivo = !!v; });
} catch { /* entorno sin AccessibilityInfo (tests) */ }

// ── Cola de voz: el director (ver ColaVoz.js) ───────────────────────────────
const OPCIONES_VOZ = { language: 'es-PE', pitch: 1.0, rate: 0.85 };

const director = crearColaVoz({
  hablar: (texto, fin) => Speech.speak(texto, { ...OPCIONES_VOZ, onDone: fin, onStopped: fin, onError: fin }),
  parar: () => Speech.stop(),
  anotar: (tipo, datos) => {
    RegistroCampo.anotar(tipo, datos);
    RegistroSensores.voz(tipo, datos); // solo si se graba el registro de sensores
  },
});

export const AudioFeedbackService = {
  /** true si TalkBack está activo. */
  lectorActivo: () => lectorActivo,

  /**
   * Mensajes de INTERFAZ (bienvenida, "estación seleccionada"…).
   * Con TalkBack: los dice TalkBack (no se superpone con lo que está leyendo
   * ni se repite dos veces). Sin TalkBack: los dice la voz de la app.
   * Los avisos CRÍTICOS del viaje (próxima parada, llegaste) usan speak():
   * deben sonar aunque la pantalla esté apagada, y ahí TalkBack no habla.
   */
  anunciar: (text) => {
    if (!text) return;
    if (lectorActivo) {
      RegistroCampo.anotar('voz', { texto: text, via: 'talkback' });
      AccessibilityInfo.announceForAccessibility(text);
    } else {
      AudioFeedbackService.speak(text);
    }
  },

  /**
   * Habla un mensaje, por el director de voz.
   * - { critico: true } = P1 navegación (próxima parada, llegaste): solo lo corta
   *   un aviso de seguridad, y en ese caso se repite después.
   * - { prioridad: PRIORIDAD.X } para elegir el nivel (ver ColaVoz.js).
   * - { grupo } una indicación nueva del mismo grupo reemplaza a la que espera.
   * - Sin opciones = P2 (interfaz): corta a otro P2, como antes.
   * - El mismo texto repetido en menos de 8 s se ignora.
   */
  speak: (text, { critico = false, prioridad, grupo = null } = {}) =>
    director.decir(text, {
      prioridad: prioridad ?? (critico ? PRIORIDAD.NAVEGACION : PRIORIDAD.NORMAL),
      grupo,
    }),

  /**
   * Dice YA un texto corto (p. ej. el nombre de la estación tocada), aunque se
   * haya dicho hace poco: tocar dos veces la misma estación debe repetirla.
   */
  leerAhora: (text) => {
    director.olvidarUltimo();
    AudioFeedbackService.speak(text);
  },

  stop: () => director.detener(),

  isAvailable: async () => {
    return Speech.isAvailableAsync();
  },

  /**
   * Lee una lista frase por frase (p. ej. todas las estaciones).
   * onItem(i) avisa cuál se está leyendo, para resaltarla en pantalla.
   * Devuelve una función para detener la lectura.
   */
  speakSequence: (texts, { onItem, onDone, pauseMs = 250 } = {}) => {
    let cancelado = false;
    let timer = null;
    RegistroCampo.anotar('voz', { lista: texts.length, primero: texts[0] ?? null });
    // Lectura pedida por el usuario: reemplaza lo que estuviera sonando.
    director.detener();
    const leer = (i) => {
      if (cancelado) return;
      if (i >= texts.length) {
        onDone?.();
        return;
      }
      onItem?.(i);
      Speech.speak(texts[i], {
        language: 'es-PE',
        pitch: 1.0,
        rate: 0.85,
        onDone: () => { timer = setTimeout(() => leer(i + 1), pauseMs); },
        onError: () => { timer = setTimeout(() => leer(i + 1), pauseMs); },
      });
    };
    leer(0);
    return () => {
      cancelado = true;
      if (timer) clearTimeout(timer);
      Speech.stop();
    };
  },
};
