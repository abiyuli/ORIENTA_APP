// T7 (Gian) — Registro de SENSORES de la app de calibración (lo usa RegistroSensores.js).
//
// Las muestras, la altitud, los pasos, los eventos y las acciones las escribe la
// librería (AuraOrquestador.registrador → EscritorRegistro, en Kotlin): por el
// puente de React Native no pasan 50 líneas por segundo. Desde JS solo se
// inicia/detiene el registro y se agregan las líneas que nacen en la app:
//   - «Marcar puerta» (punto real donde está la persona),
//   - lo que hizo ColaVoz con cada frase (dicha / caducada / cortada / repetida),
//   - la cabecera `meta`.
// La hora `t` la pone el lado nativo, con el mismo reloj que las muestras.
//
// Formato (una línea JSON por registro) — 02_TAREAS.md, T7:
//   {"tipo":"muestra","t":12.34,"acc":[x,y,z],"grav":[x,y,z],"giro":[x,y,z],"mag":[x,y,z]|null,"magNoCal":false,"rumboSistema":null}
//   {"tipo":"altitud","t":12.35,"m":153.2}
//   {"tipo":"paso_hw","t":12.80}
//   {"tipo":"marca","t":20.1,"puntoId":"pt_grmw0xnh5q_44","nota":"puerta real"}
//   {"tipo":"evento","t":21.0,"json":{...EventoAura...}}
//   {"tipo":"voz","t":21.0,"prioridad":1,"texto":"...","resultado":"dicha|caducada|cortada|repetida"}
//   {"tipo":"meta","celular":"...","mapa":"<sha256>","zona":"...","destino":"...","perfil":"...","modoLlevar":"mano|bolsillo"}
//   {"tipo":"accion","t":5.0,"nombre":"solicitarRuta",...}     ← agregado: llamadas del frontend

export const TIPOS = Object.freeze(['muestra', 'altitud', 'paso_hw', 'marca', 'evento', 'voz', 'meta', 'accion']);
export const RESULTADOS_VOZ = Object.freeze(['dicha', 'caducada', 'cortada', 'repetida']);
export const MODOS_LLEVAR = Object.freeze(['mano', 'bolsillo']);

/** ColaVoz registra `voz_caducada`, `voz_cortada`, `voz_repetida`; lo demás es `dicha`. */
export function resultadoDesdeColaVoz(nombre) {
  const r = String(nombre ?? '').replace(/^voz_/, '');
  return RESULTADOS_VOZ.includes(r) ? r : 'dicha';
}

/** `registro_2026-11-18_15-04-05_zn_x` (sin caracteres raros, apto para archivo). */
export function nombreArchivoRegistro(fecha, zonaId) {
  const d = fecha instanceof Date ? fecha : new Date(fecha);
  const p = (n) => String(n).padStart(2, '0');
  const sello = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  const zona = String(zonaId ?? '').replace(/[^A-Za-z0-9_-]/g, '_');
  return zona ? `registro_${sello}_${zona}` : `registro_${sello}`;
}

/**
 * Puntos para el selector de «Marcar puerta», a partir de `opciones()` de
 * AuraNativo (OpcionesMapa). Primero destinos y entradas (las puertas), luego el
 * resto; los puntos internos del pasillo (`interno`, si vinieran) al final.
 */
export function puntosParaMarcar(opciones, centroId, zonaId) {
  const centro = opciones?.centros?.find((c) => c.id === centroId);
  const zona = centro?.zonas?.find((z) => z.id === zonaId);
  const orden = { destino: 0, entrada: 1, origen: 1, servicio: 2, referencia: 3 };
  return (zona?.puntos ?? [])
    .filter((p) => p && p.id)
    .map((p) => ({ id: p.id, nombre: p.nombre ?? p.id, tipo: p.tipo ?? null }))
    .sort((a, b) => (orden[a.tipo] ?? 4) - (orden[b.tipo] ?? 4) || a.nombre.localeCompare(b.nombre, 'es'));
}

/**
 * Revisa una línea. Devuelve null si está bien o el motivo si no.
 * (Mismas reglas que FormatoRegistro.leer en Kotlin.)
 */
export function validarLinea(linea) {
  let o;
  try {
    o = JSON.parse(linea);
  } catch {
    return 'no es JSON';
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'no es un objeto';
  if (typeof o.tipo !== 'string') return 'sin tipo';
  const conT = o.tipo !== 'meta';
  if (conT && typeof o.t !== 'number') return `${o.tipo} sin t`;
  const vector = (v) => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' || x === null);
  switch (o.tipo) {
    case 'muestra':
      if (!vector(o.acc) || !vector(o.grav) || !vector(o.giro)) return 'muestra sin acc/grav/giro';
      if (o.mag !== null && o.mag !== undefined && !vector(o.mag)) return 'mag inválido';
      return null;
    case 'altitud':
      return typeof o.m === 'number' ? null : 'altitud sin m';
    case 'marca':
      return typeof o.puntoId === 'string' && o.puntoId ? null : 'marca sin puntoId';
    case 'evento':
      return o.json && typeof o.json === 'object' && typeof o.json.evento === 'string' ? null : 'evento sin json';
    case 'voz':
      return RESULTADOS_VOZ.includes(o.resultado) ? null : 'resultado de voz desconocido';
    case 'accion':
      return typeof o.nombre === 'string' ? null : 'accion sin nombre';
    default:
      return null; // paso_hw, meta y tipos futuros
  }
}

/**
 * Resumen de un registro exportado (texto NDJSON), para mostrar al detener y
 * para comparar con `ReproductorRegistroTest` en la PC.
 */
export function resumirRegistro(texto) {
  const r = {
    lineas: 0,
    porTipo: {},
    eventos: {},
    marcas: [],
    voz: { dicha: 0, caducada: 0, cortada: 0, repetida: 0 },
    meta: null,
    duracionS: 0,
    errores: [],
  };
  let tMin = Infinity;
  let tMax = -Infinity;
  const filas = String(texto ?? '').split(/\r?\n/);
  filas.forEach((linea, i) => {
    if (!linea.trim()) return;
    r.lineas++;
    const error = validarLinea(linea);
    if (error) {
      if (r.errores.length < 20) r.errores.push({ fila: i + 1, error });
      return;
    }
    const o = JSON.parse(linea);
    r.porTipo[o.tipo] = (r.porTipo[o.tipo] ?? 0) + 1;
    if (typeof o.t === 'number') {
      tMin = Math.min(tMin, o.t);
      tMax = Math.max(tMax, o.t);
    }
    if (o.tipo === 'evento') r.eventos[o.json.evento] = (r.eventos[o.json.evento] ?? 0) + 1;
    if (o.tipo === 'marca') r.marcas.push({ t: o.t, puntoId: o.puntoId, nota: o.nota ?? '' });
    if (o.tipo === 'voz') r.voz[o.resultado]++;
    if (o.tipo === 'meta' && !r.meta) r.meta = o;
  });
  r.duracionS = Number.isFinite(tMin) ? tMax - tMin : 0;
  return r;
}

/**
 * Controlador de RegistrosScreen. `nativo` es el módulo AuraNativo con las
 * funciones de T7 (iniciarRegistro, detenerRegistro, marcarPuerta,
 * registrarVoz, registrarMeta). No guarda estado de React: la pantalla lee
 * `estado()` y vuelve a pintar.
 */
export function crearRegistroCampo(nativo, { ahora = () => new Date() } = {}) {
  let estado = { activo: false, ruta: null, inicio: null, marcas: 0, ultimo: null };

  return {
    estado: () => ({ ...estado }),

    /** @param {{celular: string, centroId?: string, zonaId?: string, destinoId?: string, perfilId?: string, modoLlevar?: string}} m */
    async iniciar(m) {
      if (estado.activo) return estado.ruta;
      const modo = MODOS_LLEVAR.includes(m.modoLlevar) ? m.modoLlevar : null;
      const ruta = await nativo.iniciarRegistro(nombreArchivoRegistro(ahora(), m.zonaId));
      await nativo.registrarMeta(m.celular ?? 'desconocido', m.zonaId ?? null, m.destinoId ?? null, m.perfilId ?? null, modo);
      estado = { activo: true, ruta, inicio: ahora(), marcas: 0, ultimo: null };
      return ruta;
    },

    /** Botón grande «Marcar puerta»: el punto real elegido en el selector. */
    async marcarPuerta(puntoId, nota = '') {
      if (!estado.activo || !puntoId) return false;
      await nativo.marcarPuerta(String(puntoId), String(nota));
      estado = { ...estado, marcas: estado.marcas + 1 };
      return true;
    },

    /** Para el callback de registro de ColaVoz (`voz_caducada`, etc.). */
    async registrarVoz(prioridad, texto, nombreOResultado) {
      if (!estado.activo) return;
      await nativo.registrarVoz(Number(prioridad) | 0, String(texto ?? ''), resultadoDesdeColaVoz(nombreOResultado));
    },

    /** Devuelve { ruta, lineas, descartadas, error } del lado nativo. */
    async detener() {
      if (!estado.activo) return null;
      const r = await nativo.detenerRegistro();
      estado = { ...estado, activo: false, ultimo: r };
      return r;
    },
  };
}
