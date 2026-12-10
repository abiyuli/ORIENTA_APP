import { useEffect, useRef } from 'react';
import { FEATURES } from '../config/appConfig';
import { AudioFeedbackService, PRIORIDAD } from '../services/audio/AudioFeedbackService';
import RegistroCampo from '../services/registro/RegistroCampo';
import { crearContador, conviene, fraseAviso } from '../services/aura/AvisoPeriodico';

/**
 * Cada FEATURES.avisoPeriodicoM metros caminados en la guía interior: dice dónde está la
 * persona, recalcula la ruta desde ahí y dice hacia dónde seguir (AvisoPeriodico.js).
 * @param {object} aura    lo que devuelve useAura()
 * @param {Array}  puntos  puntos de la zona de la guía (para nombrar los nodos del pasillo)
 */
export const useAvisoPeriodico = (aura, puntos = null) => {
  const cadaM = FEATURES.avisoPeriodicoM;
  const contador = useRef(null);
  const ocupado = useRef(false);
  if (!contador.current && cadaM) contador.current = crearContador(cadaM);
  const interior = aura?.estado?.interior;

  useEffect(() => {
    if (!cadaM || !contador.current) return;
    if (!contador.current.actualizar(interior) || ocupado.current || !conviene(interior)) return;
    const ruta = interior.ruta;
    const destinoId = ruta?.destino?.id;
    if (!ruta?.centroId || !ruta?.zonaId || !destinoId) return;
    ocupado.current = true;
    (async () => {
      try {
        const r = await aura.recalcularDesdeAqui({ centroId: ruta.centroId, zonaId: ruta.zonaId, destinoId });
        const frase = fraseAviso(interior, r?.ok ? r.ruta : null, puntos);
        RegistroCampo.anotar('aviso_periodico', { frase, ok: !!r?.ok });
        if (frase) AudioFeedbackService.speak(frase, { prioridad: PRIORIDAD.NAVEGACION, grupo: 'indicacion' });
      } catch (e) {
        RegistroCampo.error('aviso_periodico', e);
      } finally {
        ocupado.current = false;
      }
    })();
  }, [interior]); // eslint-disable-line react-hooks/exhaustive-deps
};

export default useAvisoPeriodico;
