import { useEffect, useRef, useState, useCallback } from 'react';
import { FEATURES } from '../config/appConfig';
import VisionService, { ESTADO_VISION } from '../services/vision/VisionService';
import { decidir } from '../services/vision/PoliticaVision';
import { crearFiltroRepetidos, ORDENES, modoDeFase } from '../services/vision/MensajesVision';
import { crearFusionLetrero } from '../services/vision/FusionLetrero';
import { crearComparadorGps, COMPARADOR_GPS } from '../services/vision/ComparadorGps';
import { AudioFeedbackService, PRIORIDAD } from '../services/audio/AudioFeedbackService';
import { HapticsService } from '../services/haptics/HapticsService';
import RegistroCampo from '../services/registro/RegistroCampo';

// Tras pulsar "Leer letrero", la respuesta del Pi cuenta como pedida (se dice
// aunque sea "no veo ningún letrero").
const PEDIDO_MS = 8000;
// Tras un desvío o "solicitar asistencia" de AURA, el personal ATU visto se
// ofrece como ayuda.
const AYUDA_MS = 60000;

/**
 * Fase que usa la cámara. Con FEATURES.reposoEnBus = false (pruebas de nov/2026) en el
 * bus la cámara sigue como al caminar (modo camino, obstáculos y letreros).
 */
export const faseCamara = (fase, reposoEnBus = FEATURES.reposoEnBus) =>
  fase === 'bus' && !reposoEnBus ? 'caminando' : fase;

/**
 * Cámara al cuello durante el viaje: conecta, LE DICE AL PI QUÉ PROCESAR según
 * la fase (v2.0: caminando→camino, estacion→estacion, anden→anden, bus→reposo,
 * con el embarque de destino como objetivo), decide qué decir y confirma el
 * andén con el letrero.
 *
 * @param {object} p
 * @param {'caminando'|'estacion'|'anden'|'bus'} p.fase
 * @param {{id,nombre}|null} p.anden        embarque de destino (planInterior.anden)
 * @param {number|null} p.restanteM          metros que faltan según AURA
 * @param {object|null} p.ultimoEventoAura   último EventoAura ({evento:'desvio',…})
 * @param {(puntoId:string)=>void} p.confirmarPosicion   confirma el andén ("Confirmado: estás en…")
 * @param {Array|null} [p.puntosZona]                   puntos de la zona de la guía (aura.opciones)
 * @param {{x,y,posicionFijada}|null} [p.posicion]       posición por pasos (estado.interior.inercial)
 * @param {(puntoId:string)=>void} [p.corregirPosicion] corrección silenciosa por letrero (FusionLetrero)
 * @param {{latitude,longitude,accuracy}|null} [p.gps]   última lectura GPS (se compara con los pasos cada 2 s, en silencio)
 */
export const useVisionViaje = ({ fase: faseViaje, anden, restanteM, ultimoEventoAura, confirmarPosicion, puntosZona = null, posicion = null, corregirPosicion = null, gps = null }) => {
  const habilitado = FEATURES.dispositivoPi;
  const fase = faseCamara(faseViaje);
  const [estado, setEstado] = useState(habilitado ? VisionService.estado() : ESTADO_VISION.APAGADO);

  // Lo que cambia con cada render, leído desde los callbacks del Pi.
  const ctx = useRef({});
  ctx.current = { fase, anden, restanteM, confirmarPosicion, puntosZona, posicion, corregirPosicion, gps };
  const pedidoHasta = useRef(0);
  const ayudaHasta = useRef(0);
  const confirmadoPara = useRef(null); // id del andén ya confirmado por letrero
  const filtro = useRef(crearFiltroRepetidos()).current;
  const fusion = useRef(crearFusionLetrero()).current;
  const corregidoHasta = useRef(0); // la ruta_iniciada que sigue a una corrección no es una guía nueva
  const estacionesDichas = useRef(new Set()).current; // letrero "Estación UNI": una vez por viaje
  const comparador = useRef(crearComparadorGps()).current;

  // GPS vs pasos cada 2 s dentro de la estación: NO se dice nada, solo se registra y se usa
  // como segunda opinión en la fusión con letreros.
  const enEstacion = fase === 'estacion' || fase === 'anden';
  useEffect(() => {
    if (!enEstacion) { comparador.reiniciar(); return undefined; }
    const id = setInterval(() => {
      const c = ctx.current;
      const r = comparador.muestra(c.gps, c.posicion);
      if (r) RegistroCampo.anotar('gps_vs_pasos', r);
    }, COMPARADOR_GPS.PERIODO_MS);
    return () => clearInterval(id);
  }, [enEstacion]); // eslint-disable-line react-hooks/exhaustive-deps

  // Arquitectura B: la app manda. Cada cambio de fase o de embarque se le dice al Pi.
  const andenId = anden?.id ?? null;
  useEffect(() => {
    if (!habilitado) return;
    VisionService.fijarModo({ modo: modoDeFase(fase), objetivo: andenId });
  }, [habilitado, fase, andenId]);

  useEffect(() => {
    const ev = ultimoEventoAura?.evento;
    if (ev === 'desvio' || ev === 'solicitar_asistencia') {
      ayudaHasta.current = Date.now() + AYUDA_MS;
      // Si la cámara está, se le pregunta al Pi si ve personal ATU.
      if (VisionService.estado() === ESTADO_VISION.CONECTADO) VisionService.enviar(ORDENES.PERSONAL);
    }
    if (ev === 'ruta_iniciada' && Date.now() > corregidoHasta.current) {
      confirmadoPara.current = null;
      fusion.reiniciar();
      comparador.reiniciar(); // guía nueva: el ancla GPS se vuelve a tomar
    }
  }, [ultimoEventoAura]);

  useEffect(() => {
    if (!habilitado) return undefined;
    const quitarEstado = VisionService.alCambiarEstado((nuevo, previo) => {
      setEstado(nuevo);
      if (nuevo === ESTADO_VISION.CONECTADO) {
        HapticsService.light();
        AudioFeedbackService.speak(previo === ESTADO_VISION.PERDIDO ? 'Cámara conectada de nuevo.' : 'Cámara conectada.', { prioridad: PRIORIDAD.INFO });
      } else if (nuevo === ESTADO_VISION.PERDIDO && previo === ESTADO_VISION.CONECTADO) {
        // Solo si ESTABA conectada y se perdió (no al entrar a la pantalla).
        HapticsService.doublePulse();
        AudioFeedbackService.speak('Se desconectó la cámara. Sigo guiándote sin ella.', { prioridad: PRIORIDAD.NORMAL });
      }
    });

    const quitarMensaje = VisionService.alMensaje((m) => {
      const c = ctx.current;
      const ahora = Date.now();
      const pidio = ahora < pedidoHasta.current;
      const decision = decidir(m, {
        fase: c.fase,
        anden: c.anden,
        restanteM: c.restanteM,
        pidio,
        necesitaAyuda: ahora < ayudaHasta.current,
        yaConfirmado: !!c.anden && confirmadoPara.current === c.anden.id,
        estacionesDichas,
      });
      if (decision?.estacion) {
        if (decision.texto) estacionesDichas.add(decision.estacion);
        else RegistroCampo.anotar('vision_estacion_leida', { estacion: decision.estacion, texto: m.texto });
      }
      // Fusión pasos + letrero (aunque el letrero no se diga en voz): corrige en silencio si
      // está cerca y el salto es posible. La confirmación del andén ya corrige por su cuenta.
      if (m.t === 'letrero' && c.corregirPosicion && !decision?.confirmar) {
        const f = fusion.evaluar(m, { fase: c.fase, puntos: c.puntosZona, posicion: c.posicion, gps: (p) => comparador.opina(p) });
        if (f.accion !== 'ignorar' || f.dM != null) RegistroCampo.anotar('vision_fusion', f);
        if (f.accion === 'corregir') {
          corregidoHasta.current = Date.now() + 3000;
          comparador.reiniciar(); // la posición saltó: el ancla GPS se toma de nuevo aquí
          c.corregirPosicion(f.destinoId, m.tam);
        }
      }
      if (!decision) return;
      RegistroCampo.anotar('vision_decision', { msj: m.t, fase: c.fase, texto: decision.texto, p: decision.prioridad, confirmar: decision.confirmar ?? null });

      if (decision.confirmar) {
        confirmadoPara.current = decision.confirmar;
        // AURA recalcula la ruta y emite ruta_iniciada: no es una guía nueva (no reinicia
        // "ya confirmado", si no el mismo letrero volvía a confirmar a los 20 s).
        corregidoHasta.current = Date.now() + 3000;
        comparador.reiniciar();
        c.confirmarPosicion?.(decision.confirmar);
      }
      // Lo que la persona pidió se dice siempre, aunque se haya dicho hace poco.
      if (pidio && decision.texto && decision.prioridad === PRIORIDAD.NORMAL) {
        pedidoHasta.current = 0; // una respuesta por pedido
        if (decision.vibracion) HapticsService[decision.vibracion]?.();
        AudioFeedbackService.leerAhora(decision.texto);
        return;
      }
      // Respaldo por si el Pi repite (el Pi ya filtra): críticos 4 s, resto 12 s.
      if (decision.texto && !filtro({ texto: decision.texto, critico: decision.prioridad === PRIORIDAD.SEGURIDAD })) return;
      if (decision.vibracion) HapticsService[decision.vibracion]?.();
      if (decision.texto) AudioFeedbackService.speak(decision.texto, { prioridad: decision.prioridad });
    });

    const soltar = VisionService.usar();
    setEstado(VisionService.estado());
    return () => {
      quitarEstado();
      quitarMensaje();
      soltar();
    };
  }, [habilitado]);

  const pedir = useCallback(async (orden) => {
    if (!habilitado) return;
    HapticsService.light();
    if (estado !== ESTADO_VISION.CONECTADO) {
      AudioFeedbackService.speak('La cámara no está conectada.', { prioridad: PRIORIDAD.NORMAL });
      return;
    }
    pedidoHasta.current = Date.now() + PEDIDO_MS;
    AudioFeedbackService.speak(orden === ORDENES.PERSONAL ? 'Buscando personal de la ATU.' : 'Leyendo letrero.', { prioridad: PRIORIDAD.NORMAL });
    const ok = await VisionService.enviar(orden);
    if (!ok) AudioFeedbackService.speak('No pude hablar con la cámara.', { prioridad: PRIORIDAD.NORMAL });
  }, [habilitado, estado]);

  return {
    habilitado,
    estado,
    conectada: estado === ESTADO_VISION.CONECTADO,
    perdida: estado === ESTADO_VISION.PERDIDO,
    leerLetrero: () => pedir(ORDENES.LEER),
    buscarPersonal: () => pedir(ORDENES.PERSONAL),
  };
};

export default useVisionViaje;
