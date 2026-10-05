import { useEffect, useCallback } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import AuraService from '../services/aura/AuraService';
import RegistroCampo from '../services/registro/RegistroCampo';
import { HapticsService } from '../services/haptics/HapticsService';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import {
  setAuraListo,
  setAuraEstado,
  setAuraEvento,
  setRespuestaRuta,
  setAuraError,
  resetAura,
} from '../redux/slices/auraSlice';
// Mapa de ejemplo del backend. Reemplazar por el aura_mapas.json que exporte
// la app de mapeo para Estación UNI / Estación Central.
import mapaPorDefecto from '../data/aura/aura_mapas.json';

const CLAVE_ZANCADA = 'aura:factorZancada';

// Calibración al pulsar "Guíame al andén": sensores encendidos y quieto
// antes de fijar el punto de partida (brújula y giroscopio se asientan).
export const CALIBRACION_MS = 3000;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Vibración por tipo de evento (la voz ya la pone el algoritmo).
const VIBRACION = {
  aviso: 'light',
  ruta_iniciada: 'doublePulse',
  ruta_recalculada: 'doublePulse',
  llegada: 'triple',
  desvio: 'doublePulse',
  solicitar_asistencia: 'heavy',
  cambio_nivel: 'medium',
  alerta_exterior: 'medium',
  sin_ruta: 'heavy',
};

// Eventos que se locutan en modo mock (en nativo los locuta Kotlin).
const HABLADOS = new Set(Object.keys(VIBRACION));

// ---- Inicialización única, compartida por todos los componentes ----
let inicializacion = null;
let desuscribir = [];

async function inicializarUnaVez(dispatch, { hablar, mapa }) {
  const permisosOk = await AuraService.pedirPermisos();
  await AuraService.inicializar({ hablar });

  desuscribir.forEach((f) => f());
  desuscribir = [
    AuraService.suscribirEstado((e) => {
      RegistroCampo.auraEstado(e);
      dispatch(setAuraEstado(e));
    }),
    AuraService.suscribirEventos((ev) => {
      RegistroCampo.auraEvento(ev);
      dispatch(setAuraEvento(ev));
      const vib = VIBRACION[ev.evento];
      if (vib && HapticsService[vib]) HapticsService[vib]();
      if (!AuraService.esNativo && hablar && HABLADOS.has(ev.evento) && ev.texto) {
        AudioFeedbackService.speak(ev.texto);
      }
      // La zancada se aprende al reconocer esquinas: guardarla por usuario.
      if (ev.evento === 'referencia' && typeof ev.factorZancada === 'number') {
        AsyncStorage.setItem(CLAVE_ZANCADA, String(ev.factorZancada)).catch(() => {});
      }
    }),
  ];

  const guardado = await AsyncStorage.getItem(CLAVE_ZANCADA).catch(() => null);
  if (guardado) await AuraService.restaurarFactorZancada(Number(guardado));

  const mapaCargado = await AuraService.cargarMapa(mapa);
  const opciones = mapaCargado ? await AuraService.opciones() : null;

  dispatch(setAuraListo({ esNativo: AuraService.esNativo, permisosOk, mapaCargado, opciones }));
  RegistroCampo.anotar('aura_listo', {
    nativo: AuraService.esNativo,
    permisosOk,
    mapaCargado,
    centros: (opciones?.centros ?? []).map((c) => c.nombre),
  });
  if (!permisosOk) {
    dispatch(setAuraError('Sin permiso de ubicación: actívalo en Configuración para usar la guía.'));
  }
}

/**
 * Geolocalización AURA (exterior + interior) para las pantallas.
 *
 * const aura = useAura();
 * aura.opciones.centros            // estaciones → zonas → puntos
 * await aura.guiar({ centroId, zonaId, origenId, destinoId })
 * aura.estado.interior.siguienteIndicacion.texto
 */
export const useAura = ({ autoIniciar = true, hablar = true, mapa = mapaPorDefecto } = {}) => {
  const dispatch = useDispatch();
  const aura = useSelector((s) => s.aura);

  const iniciar = useCallback(() => {
    if (!inicializacion) {
      inicializacion = inicializarUnaVez(dispatch, { hablar, mapa }).catch((e) => {
        inicializacion = null;
        RegistroCampo.error('aura_inicio', e);
        dispatch(setAuraError(e?.message ?? 'No se pudo iniciar AURA'));
      });
    }
    return inicializacion;
  }, [dispatch, hablar, mapa]);

  useEffect(() => {
    if (autoIniciar) iniciar();
  }, [autoIniciar, iniciar]);

  /** Calcula la ruta y (si navegar) empieza a guiar con sensores encendidos. */
  /**
   * Calcula la ruta y (si navegar) empieza a guiar.
   *
   * Con origenId + navegar, EL MOMENTO EN QUE SE LLAMA es el punto de partida:
   *  1. se encienden los sensores y se pide quedarse quieto (calibración:
   *     la brújula da el rumbo inicial y el giroscopio aprende su sesgo);
   *  2. tras CALIBRACION_MS se fija la posición en origenId (x,y,z y la
   *     referencia del barómetro = aquí) y arranca la guía.
   */
  const guiar = useCallback(
    async ({ centroId, zonaId, origenId = null, destinoId, navegar = true, calibrar = true }) => {
      await iniciar();
      RegistroCampo.anotar('aura_guia', { pedido: { centroId, zonaId, origenId, destinoId, navegar, calibrar } });
      if (navegar) await AuraService.iniciarSensores();
      if (navegar && origenId && calibrar) {
        AudioFeedbackService.speak(
          'Este es tu punto de partida. Quédate quieto unos segundos, con el celular frente a ti. Estoy calibrando.'
        );
        await esperar(CALIBRACION_MS);
      }
      const r = await AuraService.solicitarRuta({ centroId, zonaId, origenId, destinoId, navegar });
      dispatch(setRespuestaRuta(r));
      RegistroCampo.anotar('aura_guia', {
        respuesta: { ok: !!r?.ok, motivo: r?.motivo ?? null, detalle: r?.detalle ?? null, distanciaM: r?.ruta?.distanciaTotalM ?? null },
      });
      return r;
    },
    [dispatch, iniciar]
  );

  const vistaPrevia = useCallback(
    (solicitud) => guiar({ ...solicitud, navegar: false }),
    [guiar]
  );

  const cancelar = useCallback(async () => {
    RegistroCampo.anotar('aura_guia', { cancelada: true });
    await AuraService.cancelarNavegacion();
    await AuraService.detenerSensores();
    dispatch(setRespuestaRuta(null));
  }, [dispatch]);

  const liberar = useCallback(async () => {
    desuscribir.forEach((f) => f());
    desuscribir = [];
    inicializacion = null;
    await AuraService.liberar();
    dispatch(resetAura());
  }, [dispatch]);

  return {
    ...aura,
    iniciar,
    guiar,
    vistaPrevia,
    cancelar,
    liberar,
    repetirIndicacion: () => AuraService.repetirIndicacion(),
    confirmarPosicion: (puntoId) => AuraService.confirmarPosicion(puntoId),
    confirmarIngreso: (c, z, p) => AuraService.confirmarIngreso(c, z, p),
    iniciarTrayectoExterior: (centroId) => AuraService.iniciarTrayectoExterior(centroId),
    detenerTrayectoExterior: () => AuraService.detenerTrayectoExterior(),
  };
};

export default useAura;
