import { useRef } from 'react';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';

/**
 * Elegir con DOS toques, escuchar con UNO (sin TalkBack).
 *
 * - 1 toque: corta la lectura de la lista y dice solo el nombre de lo tocado.
 * - 2 toques seguidos sobre lo mismo (≤ VENTANA_DOBLE_MS): lo elige.
 * - Con TalkBack encendido no se hace nada especial: TalkBack ya lee con un
 *   toque y activa con dos, y a la app solo le llega la activación.
 */
export const VENTANA_DOBLE_MS = 500;

export const crearToqueDoble = ({
  ahora = () => Date.now(),
  lectorActivo = () => AudioFeedbackService.lectorActivo(),
  ventanaMs = VENTANA_DOBLE_MS,
} = {}) => {
  let ultimo = { clave: null, t: -Infinity };
  let lecturas = 0;
  return (clave, { leer, elegir }) => {
    if (lectorActivo()) {
      ultimo = { clave: null, t: -Infinity };
      elegir?.();
      return 'elegir';
    }
    const t = ahora();
    if (ultimo.clave === clave && t - ultimo.t <= ventanaMs) {
      ultimo = { clave: null, t: -Infinity };
      elegir?.();
      return 'elegir';
    }
    ultimo = { clave, t };
    leer?.({ primera: lecturas === 0 });
    lecturas += 1;
    return 'leer';
  };
};

/** Un detector por pantalla. */
export const useToqueDoble = () => {
  const ref = useRef(null);
  if (!ref.current) ref.current = crearToqueDoble();
  return ref.current;
};

/** Lo que se dice con un toque: el nombre y, la primera vez, cómo elegir. */
export const fraseToque = (nombre, primera, verbo = 'elegirla') =>
  primera ? `${nombre}. Toca dos veces para ${verbo}.` : nombre;
