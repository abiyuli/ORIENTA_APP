/**
 * El Pi manda UTF-8 (json.dumps(..., ensure_ascii=False)). atob() devuelve un
 * byte por carácter, así que "Estación" llegaba como "EstaciÃ³n" y la voz lo
 * leía mal. Esto rearma los caracteres. Si algo no es UTF-8 válido, deja el
 * byte tal cual (nunca lanza error).
 */
export const decodificarUtf8 = (binario = '') => {
  let out = '';
  for (let i = 0; i < binario.length; i++) {
    const b = binario.charCodeAt(i) & 0xff;
    const cont = (k) => {
      const c = binario.charCodeAt(i + k) & 0xff;
      return i + k < binario.length && (c & 0xc0) === 0x80 ? c & 0x3f : -1;
    };
    if (b < 0x80) { out += String.fromCharCode(b); continue; }
    if ((b & 0xe0) === 0xc0) {
      const c1 = cont(1);
      if (c1 >= 0) { out += String.fromCharCode(((b & 0x1f) << 6) | c1); i += 1; continue; }
    } else if ((b & 0xf0) === 0xe0) {
      const c1 = cont(1); const c2 = cont(2);
      if (c1 >= 0 && c2 >= 0) { out += String.fromCharCode(((b & 0x0f) << 12) | (c1 << 6) | c2); i += 2; continue; }
    } else if ((b & 0xf8) === 0xf0) {
      const c1 = cont(1); const c2 = cont(2); const c3 = cont(3);
      if (c1 >= 0 && c2 >= 0 && c3 >= 0) {
        out += String.fromCodePoint(((b & 0x07) << 18) | (c1 << 12) | (c2 << 6) | c3);
        i += 3;
        continue;
      }
    }
    out += String.fromCharCode(b);
  }
  return out;
};
