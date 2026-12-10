// Contraste de color (WCAG 2.x) y revisión de un árbol renderizado: cada texto contra el
// fondo que realmente tiene detrás (el backgroundColor del contenedor más cercano).
// Lo usan las pruebas de accesibilidad (ContrasteRenderizado / ContrasteCalibracion).
import { StyleSheet } from 'react-native';

export const CONTRASTE_MINIMO = 7; // requisito ORIENTA (WCAG AAA)

/** '#abc' / '#aabbcc' / '#aabbccdd' / 'white' / 'black' → '#AABBCC' (null si no se entiende). */
export const hex = (c) => {
  if (typeof c !== 'string') return null;
  let h = c.trim();
  if (/^#[0-9a-f]{3}$/i.test(h)) h = '#' + h.slice(1).split('').map((x) => x + x).join('');
  if (/^#[0-9a-f]{6}$/i.test(h)) return h.toUpperCase();
  if (/^#[0-9a-f]{8}$/i.test(h)) return h.slice(0, 7).toUpperCase(); // alfa ignorado
  if (/^white$/i.test(h)) return '#FFFFFF';
  if (/^black$/i.test(h)) return '#000000';
  return null;
};

const luminancia = (h) => {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};

/** Razón de contraste entre dos colores '#RRGGBB'. */
export const contraste = (a, b) => {
  const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

const textoDe = (n) => (typeof n === 'string' ? n : (n?.children ?? []).map(textoDe).join(''));

/**
 * Textos con letras o números cuyo contraste con su fondo es menor que el mínimo.
 * @param arbol    resultado de render() (testing-library) o test-renderer
 * @param nombre   nombre de la pantalla (para el mensaje)
 * @param fondoRaiz color de fondo de la pantalla
 */
export const auditarContraste = (arbol, nombre, fondoRaiz, minimo = CONTRASTE_MINIMO) => {
  const malos = [];
  const visitar = (n, fondo) => {
    if (!n || typeof n === 'string') return;
    const st = StyleSheet.flatten(n.props?.style) ?? {};
    const f = hex(st.backgroundColor) ?? fondo;
    if (n.type === 'Text') {
      const col = hex(st.color);
      const t = textoDe(n).trim();
      if (col && t && /[\p{L}\p{N}]/u.test(t)) {
        const r = contraste(col, f);
        if (r < minimo) malos.push(`${nombre}: "${t.slice(0, 40)}" ${col} sobre ${f} = ${r.toFixed(2)}:1`);
      }
    }
    (n.children ?? []).forEach((c) => visitar(c, f));
  };
  const raiz = arbol.toJSON();
  (Array.isArray(raiz) ? raiz : [raiz]).forEach((r) => visitar(r, fondoRaiz));
  return [...new Set(malos)];
};
