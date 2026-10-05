import * as Speech from 'expo-speech';
import { AccessibilityInfo } from 'react-native';
import RegistroCampo from '../registro/RegistroCampo';

// ¿Está TalkBack encendido? Se mantiene al día con el evento del sistema.
let lectorActivo = false;
try {
  AccessibilityInfo.isScreenReaderEnabled?.().then((v) => { lectorActivo = !!v; }).catch(() => {});
  AccessibilityInfo.addEventListener?.('screenReaderChanged', (v) => { lectorActivo = !!v; });
} catch { /* entorno sin AccessibilityInfo (tests) */ }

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

  speak: (text) => {
    RegistroCampo.anotar('voz', { texto: text });
    Speech.stop();
    Speech.speak(text, {
      language: 'es-PE',
      pitch: 1.0,
      rate: 0.85,
    });
  },

  stop: () => {
    Speech.stop();
  },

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
    Speech.stop();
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
