/**
 * Distancia al letrero leído por la cámara del pecho (T3 de Gian, adaptado a ORIENTA).
 *
 * El Raspberry manda `tam` = ancho de la caja del letrero / ancho de la imagen (no `h_rel`).
 * Con una cámara estenopeica, un letrero de ancho real W que ocupa la fracción `tam`
 * del ancho de la imagen está a
 *
 *     d = W / (tam · 2·tan(FOV_h / 2))
 *
 * Con W = 0,80 m y FOV_h = 66° (Raspberry Pi Camera Module 3 normal):  d ≈ 0,62 / tam
 * (tam = 0,18 ⇒ 3,4 m; tam = 0,30 ⇒ 2,1 m). Se recorta a [1, 8] m.
 *
 * Con esa distancia la librería ubica a la persona d metros ANTES del punto, a lo largo
 * del pasillo (confirmarPosicionPorLetrero), en vez de ponerla EN la puerta, y no toca
 * el factor de zancada.
 *
 * Cámara al pecho, casi quieta y mirando al frente (como se usa): `tam` es estable y la
 * relación d = k / tam se puede calibrar UNA vez con el letrero real. Parado frente a un
 * letrero a 2, 4 y 6 m (wincha), anotar el `tam` de cada lectura (registro: vision_rx) y
 * pasar las mediciones a calibrarCamara(); el resultado va en CALIBRACION_CAMARA.
 *
 * Lógica pura: se prueba sin teléfono.
 */

// TODO(campo): PROVISIONALES. Calibrar midiendo `tam` del mismo letrero a 2, 4 y 6 m
// (registro de calibración, evento vision_fusion) y ajustar W o FOV hasta que coincida.
export const ANCHO_LETRERO_M = 0.8;
export const FOV_HORIZONTAL_GRADOS = 66;

export const DISTANCIA_MIN_M = 1;
export const DISTANCIA_MAX_M = 8;
/** Si el Raspberry no mandó `tam` válido (la librería usa 3 m por defecto). */
export const DISTANCIA_POR_DEFECTO_M = 3;

/**
 * Calibración de la cámara del pecho: { constante } con d = constante / tam (salida de
 * calibrarCamara). null = se usan ANCHO_LETRERO_M y FOV_HORIZONTAL_GRADOS (provisionales).
 * TODO(campo): llenar con las mediciones a 2, 4 y 6 m.
 */
export const CALIBRACION_CAMARA = null;

/**
 * Ajusta d = k / tam con mediciones reales: [{ distanciaM, tam }] (al menos 2).
 * k = Σ(d/tam) / Σ(1/tam²) (mínimos cuadrados).
 * @returns {{ constante:number, anchoEquivalenteM:number, errorM:number, mediciones:number }}
 */
export const calibrarCamara = (mediciones, { fovGrados = FOV_HORIZONTAL_GRADOS } = {}) => {
  const ok = (mediciones ?? []).filter((m) => Number.isFinite(m?.distanciaM) && m.distanciaM > 0 && Number.isFinite(m?.tam) && m.tam > 0);
  if (ok.length < 2) throw new Error('Hacen falta al menos 2 mediciones (mejor a 2, 4 y 6 m).');
  const k = ok.reduce((s, m) => s + m.distanciaM / m.tam, 0) / ok.reduce((s, m) => s + 1 / (m.tam * m.tam), 0);
  const errorM = Math.sqrt(ok.reduce((s, m) => s + (m.distanciaM - k / m.tam) ** 2, 0) / ok.length);
  return {
    constante: Math.round(k * 10000) / 10000,
    // Ancho de letrero que daría la misma k con el FOV dado (para comparar con 0,80 m).
    anchoEquivalenteM: Math.round(k * 2 * Math.tan(((fovGrados / 2) * Math.PI) / 180) * 100) / 100,
    errorM: Math.round(errorM * 100) / 100,
    mediciones: ok.length,
  };
};

/**
 * @param {number} tam ancho del letrero / ancho de la imagen, en (0, 1]
 * @returns {number|null} metros en [1, 8], o null si `tam` no sirve
 */
export const distanciaPorTam = (tam, { anchoM = ANCHO_LETRERO_M, fovGrados = FOV_HORIZONTAL_GRADOS, calibracion = CALIBRACION_CAMARA } = {}) => {
  if (typeof tam !== 'number' || !Number.isFinite(tam) || tam <= 0) return null;
  const d = calibracion?.constante > 0
    ? calibracion.constante / tam
    : anchoM / (tam * 2 * Math.tan(((fovGrados / 2) * Math.PI) / 180));
  return Math.min(DISTANCIA_MAX_M, Math.max(DISTANCIA_MIN_M, d));
};

/** Distancia a usar: la estimada o, si no hay `tam`, la de por defecto. Redondeada a 0,1 m. */
export const distanciaLetreroM = (tam) => Math.round((distanciaPorTam(tam) ?? DISTANCIA_POR_DEFECTO_M) * 10) / 10;

export default distanciaLetreroM;
