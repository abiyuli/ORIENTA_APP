import { useEffect, useCallback } from 'react';
import { Vibration } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import AsyncStorage from '@react-native-async-storage/async-storage';
import AuraService from '../services/aura/AuraService';
import RegistroCampo from '../services/registro/RegistroCampo';
import RegistroSensores from '../services/registro/RegistroSensores';
import { HapticsService } from '../services/haptics/HapticsService';
import { AudioFeedbackService, PRIORIDAD } from '../services/audio/AudioFeedbackService';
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
import mapaEstaciones from '../data/aura/aura_mapas.json';
import mapaCasa from '../data/aura/mapa_casa_prueba.json';
import { FEATURES } from '../config/appConfig';
import MapaGrabado from '../services/aura/MapaGrabado';
import { combinarMapa } from '../services/aura/GrabadorMapa';
import { fraseEvento, fraseTarjeta } from '../services/aura/FrasesPasillo';
import { confianzaDe, CONFIANZA } from '../services/aura/estadoConCampos';
import { distanciaLetreroM } from '../services/vision/distanciaLetrero';

// El mapa de la casa de prueba se añade solo si está activado (no va en el
// mapa limpio de estaciones).
const mapaPorDefecto = FEATURES.mapaCasaPrueba
  ? { ...mapaEstaciones, centros: [...mapaEstaciones.centros, ...mapaCasa.centros] }
  : mapaEstaciones;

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

// Eventos que se locutan. Desde nov/2026 los dice SIEMPRE JS (también en
// nativo): Kotlin se inicializa con hablar=false para que haya una sola voz
// (director de voz, ColaVoz.js) y no se pise con los avisos de visión.
const HABLADOS = new Set(Object.keys(VIBRACION));
// Indicaciones de giro: la nueva reemplaza a la que todavía no se dijo.
const GRUPO_EVENTO = { aviso: 'indicacion', desvio: 'indicacion', ruta_recalculada: 'indicacion' };

/** Lo que se repite al tocar la tarjeta de la guía (antes lo decía Kotlin). */
export const fraseRepetir = (estado) => {
  if (!estado) return null;
  if (estado.modo === 'EXTERIOR' || estado.modo === 'APROXIMANDO') {
    const ex = estado.exterior ?? {};
    if (!ex.destino) return null;
    return ex.distanciaM == null
      ? `Buscando señal hacia ${ex.destino}.`
      : `A ${ex.destino} le faltan ${Math.trunc(ex.distanciaM)} metros.`;
  }
  const interior = estado.interior;
  const sig = interior?.siguienteIndicacion;
  const ind = fraseTarjeta(interior);
  if (!ind) return null;
  // "Sigue de frente…" ya dice cuánto falta; un giro se anticipa con la distancia.
  const esGiro = /GIRO_(DERECHA|IZQUIERDA|CERRADO)|MEDIA_VUELTA|SUBIR|BAJAR/.test(sig?.tipo ?? '');
  const d = interior?.distanciaASiguienteM;
  return esGiro && d != null && d > 1.5 ? `En ${Math.trunc(d)} metros: ${ind}` : ind;
};

// Ruta vigente (para armar las frases de los avisos: destino y ramal final).
let rutaVigente = null;

// Corrección de posición por letrero (FusionLetrero): confirmarPosicion recalcula la ruta y
// AURA emite "ruta_iniciada". Esa vez NO se dice ni vibra (la persona sigue caminando igual).
let silencioRutaHasta = 0;
export const silenciarProximaRuta = (ms = 2500) => { silencioRutaHasta = Date.now() + ms; };

// Correcciones de posición (letrero o esquina reconocida): una vibración corta, sin voz.
const VIBRACION_CORRECCION_MS = 60;
// Mientras la confianza de la guía es DUDOSO (guía por campo: la persona puede ir mal, aún
// no se sabe) no se dicen estos avisos; sí las maniobras, el desvío, la llegada, la ayuda.
const CALLAR_SI_DUDOSO = new Set(['ruta_recalculada', 'cambio_nivel']);
let ultimoEstadoAura = null;

// ---- Inicialización única, compartida por todos los componentes ----
let inicializacion = null;
let desuscribir = [];
let mapaBase = null;     // el mapa que viene en la app (sin lo grabado)
let permisosGuardados = null;

/**
 * Carga en el algoritmo: mapa de la app + zona grabada con "Grabar mapa
 * nuevo" (si el usuario eligió usarla). Devuelve las opciones nuevas.
 */
async function cargarMapaCombinado(mapa) {
  const grabado = FEATURES.mapaGrabado ? await MapaGrabado.cargarParaApp().catch(() => null) : null;
  const final = combinarMapa(mapa, grabado);
  const mapaCargado = await AuraService.cargarMapa(final);
  const opciones = mapaCargado ? await AuraService.opciones() : null;
  return { mapaCargado, opciones, grabado: grabado ? { centroId: grabado.centroId, zonaId: grabado.zona?.id, guardado: grabado.guardado } : null, final };
}

async function cargarMapaCombinadoSoloLectura(mapa) {
  const grabado = FEATURES.mapaGrabado ? await MapaGrabado.cargarParaApp().catch(() => null) : null;
  return combinarMapa(mapa, grabado);
}

async function inicializarUnaVez(dispatch, { hablar, mapa }) {
  const permisosOk = await AuraService.pedirPermisos();
  permisosGuardados = permisosOk;
  mapaBase = mapa;
  // hablar=false: Kotlin no usa su TextToSpeech; JS dice los eventos.
  await AuraService.inicializar({ hablar: false });

  desuscribir.forEach((f) => f());
  desuscribir = [
    AuraService.suscribirEstado((e) => {
      ultimoEstadoAura = e;
      RegistroCampo.auraEstado(e);
      dispatch(setAuraEstado(e));
    }),
    AuraService.suscribirEventos((ev) => {
      RegistroCampo.auraEvento(ev);
      dispatch(setAuraEvento(ev));
      // Piso estimado solo con acelerómetro: ni voz ni vibración (en el bus
      // disparaba "Subiste un piso" decenas de veces; prueba del 7/10/2026).
      // El piso deducido por el mapa (ya camina por el pasillo del otro piso) sí es fiable.
      const fuentePiso = String(ev.fuente ?? '');
      const pisoDudoso = ev.evento === 'cambio_nivel' && !fuentePiso.startsWith('barómetro') && fuentePiso !== 'mapa';
      const silenciada = ev.evento === 'ruta_iniciada' && Date.now() < silencioRutaHasta;
      if (silenciada) silencioRutaHasta = 0;
      const dudoso = confianzaDe(ultimoEstadoAura) === CONFIANZA.DUDOSO && CALLAR_SI_DUDOSO.has(ev.evento);
      if (dudoso) RegistroCampo.anotar('aura_callado_dudoso', { evento: ev.evento, texto: ev.texto ?? null });
      const vib = pisoDudoso || silenciada || dudoso ? null : VIBRACION[ev.evento];
      if (vib && HapticsService[vib]) HapticsService[vib]();
      if (ev.evento === 'referencia') Vibration.vibrate(VIBRACION_CORRECCION_MS);
      if (ev.ruta && (ev.evento === 'ruta_iniciada' || ev.evento === 'ruta_recalculada')) rutaVigente = ev.ruta;
      // Frases de pasillo (FrasesPasillo): sin brújula, reloj, cardinales ni nodos internos.
      // null = no se dice (p. ej. "sigue recto" por una curvita del mapa grabado).
      const frase = HABLADOS.has(ev.evento) ? fraseEvento(ev, { ruta: rutaVigente }) : null;
      if (frase !== ev.texto) RegistroCampo.anotar('aura_frase', { evento: ev.evento, kotlin: ev.texto ?? null, dicha: frase });
      if (hablar && !pisoDudoso && !silenciada && !dudoso && frase) {
        AudioFeedbackService.speak(frase, { prioridad: PRIORIDAD.NAVEGACION, grupo: GRUPO_EVENTO[ev.evento] ?? null });
      }
      if (ev.evento === 'llegada') rutaVigente = null;
      // Registro de sensores: unos segundos más tras llegar (la persona se detiene en la puerta).
      if (ev.evento === 'llegada') setTimeout(() => { RegistroSensores.detener('llegada'); }, 5000);
      // La zancada se aprende al reconocer esquinas: guardarla por usuario.
      if (ev.evento === 'referencia' && typeof ev.factorZancada === 'number') {
        AsyncStorage.setItem(CLAVE_ZANCADA, String(ev.factorZancada)).catch(() => {});
      }
    }),
  ];

  const guardado = await AsyncStorage.getItem(CLAVE_ZANCADA).catch(() => null);
  if (guardado) await AuraService.restaurarFactorZancada(Number(guardado));

  const { mapaCargado, opciones, grabado } = await cargarMapaCombinado(mapa);

  dispatch(setAuraListo({ esNativo: AuraService.esNativo, permisosOk, mapaCargado, opciones }));
  RegistroCampo.anotar('aura_listo', {
    nativo: AuraService.esNativo,
    permisosOk,
    mapaCargado,
    mapaGrabado: grabado,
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
      // App de calibración: sensores crudos a archivo desde antes de calibrar (reproducible en la PC).
      if (navegar) await RegistroSensores.iniciar({ centroId, zonaId, destinoId });
      if (navegar) await AuraService.iniciarSensores();
      if (navegar && origenId && calibrar) {
        // P1: el "ruta iniciada" que llega después espera a que termine.
        AudioFeedbackService.speak(
          'Este es tu punto de partida. Quédate quieto unos segundos, con el celular frente a ti. Estoy calibrando.',
          { prioridad: PRIORIDAD.NAVEGACION }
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
    await RegistroSensores.detener('cancelada');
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

  /**
   * Vuelve a cargar el mapa (p. ej. tras "Usar este mapa en la app").
   * @returns {Promise<object|null>} el mapa completo cargado (para exportarlo)
   */
  const recargarMapa = useCallback(async () => {
    await iniciar();
    const { mapaCargado, opciones, grabado, final } = await cargarMapaCombinado(mapaBase ?? mapa);
    dispatch(setAuraListo({ esNativo: AuraService.esNativo, permisosOk: permisosGuardados, mapaCargado, opciones }));
    RegistroCampo.anotar('aura_mapa_recargado', { mapaCargado, mapaGrabado: grabado });
    return mapaCargado ? final : null;
  }, [dispatch, iniciar, mapa]);

  return {
    ...aura,
    recargarMapa,
    /** Mapa de la app + zona grabada (sin recargar nada). */
    mapaActual: async () => (await cargarMapaCombinadoSoloLectura(mapaBase ?? mapa)),
    iniciar,
    guiar,
    vistaPrevia,
    cancelar,
    liberar,
    // Kotlin ya no habla: la frase se arma aquí y la dice el director de voz.
    repetirIndicacion: () => {
      const frase = fraseRepetir(aura.estado);
      if (frase) AudioFeedbackService.leerAhora(frase);
    },
    confirmarPosicion: (puntoId) => AuraService.confirmarPosicion(puntoId),
    /**
     * Recalcula la ruta DESDE DONDE ESTÁ la persona (posición por pasos) y sigue guiando,
     * sin calibrar ni anunciar «ruta iniciada» (lo anuncia quien llama, p. ej. el aviso
     * periódico). Devuelve la respuesta de AURA ({ ok, ruta, ... }).
     */
    recalcularDesdeAqui: async ({ centroId, zonaId, destinoId }) => {
      silenciarProximaRuta();
      const r = await AuraService.solicitarRuta({ centroId, zonaId, origenId: null, destinoId, navegar: true });
      if (r?.ok && r.ruta) rutaVigente = r.ruta;
      RegistroCampo.anotar('aura_recalculo_periodico', { ok: !!r?.ok, motivo: r?.motivo ?? null, distanciaM: r?.ruta?.distanciaTotalM ?? null });
      return r;
    },
    /** Igual que confirmarPosicion, pero sin anunciar la ruta recalculada (letrero en el camino). */
    corregirPosicion: (puntoId) => {
      silenciarProximaRuta();
      return AuraService.confirmarPosicion(puntoId);
    },
    /**
     * Letrero leído por la cámara (FusionLetrero): la persona está a unos metros ANTES del
     * punto (por el tamaño del letrero, `tam`). Corrige solo el avance, sin calibrar la
     * zancada ni recalcular la ruta; vibra corto si se aplicó. «Estoy aquí» y la
     * confirmación del andén siguen usando confirmarPosicion / corregirPosicion.
     */
    corregirPorLetrero: async (puntoId, tam) => {
      const distanciaM = distanciaLetreroM(tam);
      const ok = await AuraService.confirmarPosicionPorLetrero(puntoId, distanciaM).catch(() => false);
      if (ok) Vibration.vibrate(VIBRACION_CORRECCION_MS);
      RegistroCampo.anotar('aura_corrige_letrero', { puntoId, tam: tam ?? null, distanciaM, ok });
      return ok;
    },
    confirmarIngreso: (c, z, p) => AuraService.confirmarIngreso(c, z, p),
    iniciarTrayectoExterior: (centroId) => AuraService.iniciarTrayectoExterior(centroId),
    detenerTrayectoExterior: () => AuraService.detenerTrayectoExterior(),
  };
};

export default useAura;
