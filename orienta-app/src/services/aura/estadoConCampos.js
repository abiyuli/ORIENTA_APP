/**
 * Campos de la guía por campo en `estado.interior` (librería del 17/11/2026, T0/T2).
 * Siempre presentes y con tipo válido, aunque el módulo nativo sea viejo o sea el mock.
 * No cambia ni quita ninguna clave existente.
 */
export const CONFIANZA = Object.freeze({ EN_RUTA: 'EN_RUTA', DUDOSO: 'DUDOSO', DESVIADO: 'DESVIADO' });

const numeroONull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export const interiorConCampos = (interior) => {
  if (!interior || typeof interior !== 'object') return interior ?? null;
  return {
    ...interior,
    confianza: Object.values(CONFIANZA).includes(interior.confianza) ? interior.confianza : CONFIANZA.EN_RUTA,
    campoActivo: interior.campoActivo === true,
    distanciaCaminableM: numeroONull(interior.distanciaCaminableM),
    perdidaProgresoM: numeroONull(interior.perdidaProgresoM),
    rumboSugerido: numeroONull(interior.rumboSugerido),
  };
};

export const estadoConCampos = (estado) =>
  estado && typeof estado === 'object' ? { ...estado, interior: interiorConCampos(estado.interior) } : estado;

/** Confianza del último estado (EN_RUTA si no viene). */
export const confianzaDe = (estado) => {
  const c = estado?.interior?.confianza;
  return c === CONFIANZA.DUDOSO || c === CONFIANZA.DESVIADO ? c : CONFIANZA.EN_RUTA;
};

export default estadoConCampos;
