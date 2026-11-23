// ── Mock de AURA para Expo Go / web / tests ──────────────────────────────────
// Misma API que el módulo nativo, pero con las salidas REALES de ejemplo que
// dejó el equipo de backend (aura-algoritmo/ejemplos/contrato). Permite
// desarrollar pantallas sin compilar el módulo Kotlin.

import opcionesEjemplo from '../../data/aura/mock_opciones.json';
import respuestaEjemplo from '../../data/aura/mock_respuesta_ruta.json';
import estadoEjemplo from '../../data/aura/mock_estado.json';
import eventosEjemplo from '../../data/aura/mock_eventos.json';

const clonar = (o) => JSON.parse(JSON.stringify(o));

const ESTADO_INACTIVO = {
  modo: 'INACTIVO',
  sensoresActivos: false,
  tieneMapa: false,
  interior: { navegando: false, ruta: null, llegada: false, desviado: false },
  exterior: { activo: false, fase: 'SIN_DESTINO' },
};

export class AuraServiceMock {
  constructor({ intervaloEventosMs = 3000 } = {}) {
    this.esNativo = false;
    this.tieneGpsNativo = false;
    this.intervaloEventosMs = intervaloEventosMs;
    this._estado = clonar(ESTADO_INACTIVO);
    this._subsEstado = new Set();
    this._subsEvento = new Set();
    this._timer = null;
    this._inicializado = false;
    this._factorZancada = 1.0;
  }

  // ---- ciclo de vida ----
  estaInicializado() { return this._inicializado; }
  async inicializar() { this._inicializado = true; this._publicar(); return true; }
  async liberar() { this._detenerGuia(); this._inicializado = false; }
  async pedirPermisos() { return true; }

  // ---- mapa ----
  async cargarMapa() { this._estado.tieneMapa = true; this._publicar(); return true; }
  async opciones() { return clonar(opcionesEjemplo); }

  // ---- sensores ----
  async iniciarSensores() { this._estado.sensoresActivos = true; this._publicar(); }
  async detenerSensores() { this._estado.sensoresActivos = false; this._publicar(); }

  // ---- interior ----
  async seleccionarZona() { return true; }
  async iniciarEn() { this._estado.modo = 'INTERIOR'; this._publicar(); return true; }
  async confirmarPosicion() { return true; }
  async confirmarPosicionPorLetrero() { return true; }

  // Registro de sensores: solo existe en el módulo nativo.
  get tieneRegistroSensores() { return false; }
  async iniciarRegistroSensores() { return null; }
  async detenerRegistroSensores() { return null; }
  async marcarPuerta() {}
  async registrarVozSensores() {}
  async registrarMetaSensores() {}
  async leerRegistroSensores() { return null; }
  async confirmarIngreso() { this._estado.modo = 'INTERIOR'; this._publicar(); return true; }

  async solicitarRuta(solicitud) {
    if (!solicitud?.destinoId) {
      return { ok: false, ruta: null, motivo: 'PUNTO_INEXISTENTE', detalle: 'Falta el destino.' };
    }
    const respuesta = clonar(respuestaEjemplo);
    if (solicitud.navegar !== false) this._iniciarGuia();
    return respuesta;
  }

  async cancelarNavegacion() {
    this._detenerGuia();
    this._estado = { ...clonar(ESTADO_INACTIVO), tieneMapa: true };
    this._publicar();
  }

  async repetirIndicacion() {
    const ind = this._estado?.interior?.siguienteIndicacion;
    if (ind) this._emitirEvento({ evento: 'aviso', indicacion: ind, texto: ind.texto });
  }

  // ---- exterior ----
  async iniciarTrayectoExterior(centroId) {
    this._estado.modo = 'EXTERIOR';
    this._estado.exterior = { activo: true, fase: 'EN_RUTA', destinoCentroId: centroId, distanciaM: 850 };
    this._publicar();
    return true;
  }
  async detenerTrayectoExterior() {
    this._estado.exterior = { activo: false, fase: 'SIN_DESTINO' };
    if (this._estado.modo !== 'INTERIOR') this._estado.modo = 'INACTIVO';
    this._publicar();
  }

  // ---- GPS del viaje / segundo plano (sin efecto en el mock) ----
  async mantenerEnSegundoPlano() { return false; }
  async liberarSegundoPlano() {}

  // ---- estado y calibración ----
  async estado() { return clonar(this._estado); }
  async factorZancada() { return this._factorZancada; }
  async restaurarFactorZancada(f) { this._factorZancada = f; }

  // ---- suscripciones ----
  suscribirEstado(cb) { this._subsEstado.add(cb); return () => this._subsEstado.delete(cb); }
  suscribirEventos(cb) { this._subsEvento.add(cb); return () => this._subsEvento.delete(cb); }

  // ---- interno ----
  _publicar() { const e = clonar(this._estado); this._subsEstado.forEach((cb) => cb(e)); }
  _emitirEvento(ev) { this._subsEvento.forEach((cb) => cb(clonar(ev))); }

  _iniciarGuia() {
    this._detenerGuia();
    this._estado = clonar(estadoEjemplo);
    this._publicar();
    let i = 0;
    const siguiente = () => {
      if (i >= eventosEjemplo.length) { this._timer = null; return; }
      const ev = eventosEjemplo[i++];
      if (ev.evento === 'llegada') {
        this._estado.interior = { ...this._estado.interior, navegando: false, llegada: true };
        this._publicar();
      }
      this._emitirEvento(ev);
      this._timer = setTimeout(siguiente, this.intervaloEventosMs);
    };
    this._timer = setTimeout(siguiente, 0);
  }

  _detenerGuia() {
    if (this._timer) clearTimeout(this._timer);
    this._timer = null;
  }
}

export default AuraServiceMock;
