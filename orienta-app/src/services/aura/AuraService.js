// ── AuraService: la única puerta del frontend hacia aura-algoritmo ───────────
//
// aura-algoritmo (Kotlin) hace la geolocalización:
//   · EXTERIOR: GPS con avisos a 300 m y 50 m de la estación.
//   · INTERIOR: dentro de la estación (sin GPS) cuenta pasos y rumbo con los
//     sensores del celular, detecta cambios de piso con el barómetro y guía
//     por una ruta calculada sobre el mapa grabado con la app de mapeo.
//
// Si la app corre con el módulo nativo compilado (development build), se usa
// el algoritmo real. En Expo Go / web / tests se usa AuraServiceMock, que
// devuelve las salidas de ejemplo del equipo de backend.
//
// Contrato (JSON) — ver aura-algoritmo/ejemplos/contrato:
//   opciones()                 → { centros: [{ id, nombre, lat, lng, zonas: [{ id, nombre, puntos }] }] }
//   solicitarRuta(solicitud)   → { ok, ruta, motivo, detalle }
//       solicitud = { centroId, zonaId, origenId|null, destinoId, navegar }
//   suscribirEstado(cb)        → cb(EstadoAura) ~4 veces/s
//       EstadoAura = { modo: INACTIVO|EXTERIOR|APROXIMANDO|INTERIOR,
//                      sensoresActivos, tieneMapa, interior, exterior }
//   suscribirEventos(cb)       → cb({ evento, texto, ... })
//       evento: aviso | ruta_iniciada | ruta_recalculada | llegada | desvio |
//               solicitar_asistencia | cambio_nivel | referencia | sin_ruta |
//               alerta_exterior

import { PermissionsAndroid, Platform } from 'react-native';
import AuraNativo from '../../../modules/aura-nativo';
import { AuraServiceMock } from './AuraServiceMock';
import { estadoConCampos } from './estadoConCampos';

const parsear = (texto) => {
  if (texto == null) return null;
  try {
    return JSON.parse(texto);
  } catch (e) {
    console.warn('[AuraService] JSON inválido del módulo nativo', e);
    return null;
  }
};

class AuraServiceNativo {
  constructor(nativo) {
    this.esNativo = true;
    this._n = nativo;
    // Un APK compilado antes de agregar el GPS nativo no tiene estas funciones.
    this.tieneGpsNativo = typeof nativo.iniciarUbicacionContinua === 'function';
    this._usuariosGps = 0;
    this._inicioGps = null;
  }

  // ---- ciclo de vida ----

  estaInicializado() {
    return this._n.estaInicializado();
  }

  /**
   * @param {object} [opts]
   * @param {boolean} [opts.hablar=true] el algoritmo locuta sus avisos con el TTS de Android.
   * @param {number} [opts.intervaloEstadoMs=250] cada cuánto llega el estado a JS.
   */
  async inicializar({ hablar = true, intervaloEstadoMs = 250 } = {}) {
    return this._n.inicializar(hablar, intervaloEstadoMs);
  }

  async liberar() {
    return this._n.liberar();
  }

  /** Pide ubicación, reconocimiento de actividad (pasos) y notificaciones. */
  async pedirPermisos() {
    if (Platform.OS !== 'android') return false;
    const permisos = this._n.permisosNecesarios();
    const res = await PermissionsAndroid.requestMultiple(permisos);
    // Sin ubicación fina no hay nada que hacer; el resto degrada con gracia.
    return res[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION] === PermissionsAndroid.RESULTS.GRANTED;
  }

  // ---- mapa ----

  /** @param {object|string} mapa contenido de aura_mapas.json */
  async cargarMapa(mapa) {
    const texto = typeof mapa === 'string' ? mapa : JSON.stringify(mapa);
    return this._n.cargarMapa(texto);
  }

  async opciones() {
    return parsear(await this._n.opciones());
  }

  // ---- sensores ----

  async iniciarSensores() { return this._n.iniciarSensores(); }
  async detenerSensores() { return this._n.detenerSensores(); }

  // ---- interior ----

  async seleccionarZona(centroId, zonaId) { return this._n.seleccionarZona(centroId, zonaId); }
  /** El usuario está parado sobre un punto del mapa (p. ej. la puerta). */
  async iniciarEn(puntoId) { return this._n.iniciarEn(puntoId); }
  /** "Estoy aquí": corrige la deriva sobre un punto conocido. */
  async confirmarPosicion(puntoId) { return this._n.confirmarPosicion(puntoId); }
  /**
   * Letrero leído por la cámara a unos `distanciaM` m: corrige solo el avance a lo largo
   * del pasillo, sin calibrar la zancada ni recalcular. false si el módulo es viejo.
   */
  async confirmarPosicionPorLetrero(puntoId, distanciaM) {
    if (typeof this._n.confirmarPosicionPorLetrero !== 'function') return false;
    if (typeof puntoId !== 'string' || !puntoId || !Number.isFinite(distanciaM)) return false;
    return (await this._n.confirmarPosicionPorLetrero(puntoId, distanciaM)) === true;
  }
  /** Llegó a la estación: apaga GPS, enciende sensores y arranca en la entrada. */
  async confirmarIngreso(centroId, zonaId, puntoEntradaId) {
    return this._n.confirmarIngreso(centroId, zonaId, puntoEntradaId);
  }

  /**
   * @param {{centroId:string, zonaId:string, origenId?:string|null, destinoId:string, navegar?:boolean}} solicitud
   * @returns {Promise<{ok:boolean, ruta:object|null, motivo:string|null, detalle:string|null}>}
   */
  async solicitarRuta({ centroId, zonaId, origenId = null, destinoId, navegar = true }) {
    const json = JSON.stringify({ centroId, zonaId, origenId, destinoId, navegar });
    return parsear(await this._n.solicitarRuta(json));
  }

  async cancelarNavegacion() { return this._n.cancelarNavegacion(); }
  async repetirIndicacion() { return this._n.repetirIndicacion(); }

  // ---- exterior ----

  async iniciarTrayectoExterior(centroId) { return this._n.iniciarTrayectoExterior(centroId); }
  async detenerTrayectoExterior() { return this._n.detenerTrayectoExterior(); }

  // ---- estado y calibración ----

  async estado() { return parsear(await this._n.estado()); }
  async factorZancada() { return this._n.factorZancada(); }
  async restaurarFactorZancada(factor) { return this._n.restaurarFactorZancada(factor); }

  // ---- registro de sensores (app de calibración; ver RegistrosScreen) ----

  get tieneRegistroSensores() { return typeof this._n.iniciarRegistro === 'function'; }
  /** @returns {Promise<string|null>} ruta del archivo .ndjson en el celular */
  async iniciarRegistroSensores(nombre) {
    if (!this.tieneRegistroSensores) return null;
    return this._n.iniciarRegistro(nombre);
  }
  /** @returns {Promise<{ruta,lineas,descartadas,error}|null>} */
  async detenerRegistroSensores() {
    if (!this.tieneRegistroSensores) return null;
    return this._n.detenerRegistro();
  }
  async marcarPuerta(puntoId, nota = '') {
    if (typeof this._n.marcarPuerta !== 'function') return;
    await this._n.marcarPuerta(puntoId, nota);
  }
  async registrarVozSensores(prioridad, texto, resultado) {
    if (typeof this._n.registrarVoz !== 'function') return;
    await this._n.registrarVoz(prioridad ?? 2, String(texto ?? ''), resultado);
  }
  async registrarMetaSensores({ celular = '', zona = null, destino = null, perfil = null, modoLlevar = null } = {}) {
    if (typeof this._n.registrarMeta !== 'function') return;
    await this._n.registrarMeta(celular, zona, destino, perfil, modoLlevar);
  }
  async leerRegistroSensores(ruta) {
    if (typeof this._n.leerRegistro !== 'function') return null;
    return this._n.leerRegistro(ruta);
  }

  // ---- GPS del viaje (sigue con la pantalla apagada) ----

  /**
   * Lecturas de GPS desde el módulo nativo. Varias pantallas pueden
   * suscribirse: el GPS se enciende con la primera y se apaga con la última.
   * @returns {{ quitar: () => void, inicio: Promise<boolean> }}
   *   inicio = false si no hay permiso o el GPS/red están apagados.
   */
  suscribirUbicacion(cb, { intervaloMs = 1000 } = {}) {
    const sub = this._n.addListener('onUbicacion', cb);
    this._usuariosGps += 1;
    if (this._usuariosGps === 1 || !this._inicioGps) {
      this._inicioGps = this._n.iniciarUbicacionContinua(intervaloMs).catch(() => false);
    }
    const inicio = this._inicioGps;
    let quitado = false;
    return {
      inicio,
      quitar: () => {
        if (quitado) return;
        quitado = true;
        sub.remove();
        this._usuariosGps = Math.max(0, this._usuariosGps - 1);
        if (this._usuariosGps === 0) {
          this._inicioGps = null;
          this._n.detenerUbicacionContinua().catch(() => {});
        }
      },
    };
  }

  /** Notificación fija "viaje en curso": mantiene el GPS con la pantalla apagada. */
  async mantenerEnSegundoPlano(texto) {
    if (typeof this._n.mantenerEnSegundoPlano !== 'function') return false;
    return this._n.mantenerEnSegundoPlano(texto);
  }

  async liberarSegundoPlano() {
    if (typeof this._n.liberarSegundoPlano !== 'function') return;
    await this._n.liberarSegundoPlano();
  }

  // ---- suscripciones (devuelven la función para desuscribirse) ----

  suscribirEstado(cb) {
    const sub = this._n.addListener('onEstado', ({ json }) => {
      const e = parsear(json);
      if (e) cb(estadoConCampos(e));
    });
    return () => sub.remove();
  }

  suscribirEventos(cb) {
    const sub = this._n.addListener('onEvento', ({ json }) => {
      const ev = parsear(json);
      if (ev) cb(ev);
    });
    return () => sub.remove();
  }
}

export const AuraService = AuraNativo ? new AuraServiceNativo(AuraNativo) : new AuraServiceMock();

export default AuraService;
