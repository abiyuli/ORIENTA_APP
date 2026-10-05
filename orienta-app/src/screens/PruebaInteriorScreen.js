// ── Prueba de la guía interior (solo para el equipo) ─────────────────────────
//
// Laboratorio del algoritmo AURA dentro de una estación: muestra en vivo lo que
// calcula (posición x/y, piso, pasos, rumbo, brújula, barómetro), dibuja el
// plano de la zona con tu rastro, y deja probar:
//   · Fijar posición en el origen (con calibración) y caminar libre: ¿el punto
//     rojo sigue tu recorrido real?
//   · Guiar a CUALQUIER embarque del mapa.
//   · "Estoy aquí" sobre cualquier punto, para corregir la deriva.
//   · Medir un tramo: marca inicio, camina una distancia conocida (p. ej. 10 m
//     con wincha) y compara con lo que midió la app.
// Todo queda en el registro de prueba (tipos aura_estado, aura_evento, lab).

import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, Alert, useWindowDimensions, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAura, CALIBRACION_MS } from '../hooks/useAura';
import AuraService from '../services/aura/AuraService';
import RegistroCampo from '../services/registro/RegistroCampo';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import { HapticsService } from '../services/haptics/HapticsService';
import MiniMapaInterior from '../components/navigation/MiniMapaInterior';
import { COLORS, SPACING, BORDER_RADIUS } from '../utils/constants';

const CARDINALES = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const cardinal = (g) => (Number.isFinite(g) ? CARDINALES[Math.round((((g % 360) + 360) % 360) / 45) % 8] : '—');
const f = (v, d = 1, suf = '') => (Number.isFinite(v) ? `${v.toFixed(d)}${suf}` : '—');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_RASTRO = 300;

const Boton = ({ titulo, onPress, color = COLORS.primary, deshabilitado, hint }) => (
  <Pressable
    onPress={onPress}
    disabled={deshabilitado}
    accessibilityRole="button"
    accessibilityLabel={titulo}
    accessibilityHint={hint}
    accessibilityState={{ disabled: !!deshabilitado }}
    style={({ pressed }) => [styles.boton, { backgroundColor: color }, (pressed || deshabilitado) && { opacity: 0.5 }]}
  >
    <Text style={styles.botonTxt}>{titulo}</Text>
  </Pressable>
);

const Dato = ({ etiqueta, valor, alerta }) => (
  <View style={styles.dato} accessible accessibilityLabel={`${etiqueta}: ${valor}`}>
    <Text style={styles.datoEtq}>{etiqueta}</Text>
    <Text style={[styles.datoVal, alerta && { color: COLORS.error }]}>{valor}</Text>
  </View>
);

const PruebaInteriorScreen = ({ navigation }) => {
  const { width } = useWindowDimensions();
  const isDark = useColorScheme() === 'dark';
  const aura = useAura();
  const { estado, opciones, esNativo, ultimoEvento, error } = aura;

  // ── Selección de estación / zona / puntos ───────────────────────────────
  const centros = useMemo(() => (opciones?.centros ?? []).filter((c) => c.zonas?.length), [opciones]);
  const [centroId, setCentroId] = useState(null);
  const [zonaId, setZonaId] = useState(null);
  const [origenId, setOrigenId] = useState(null);
  const [destinoId, setDestinoId] = useState(null);

  const centro = centros.find((c) => c.id === centroId) ?? centros[0] ?? null;
  const zona = centro?.zonas.find((z) => z.id === zonaId) ?? centro?.zonas[0] ?? null;
  const puntos = zona?.puntos ?? [];
  const origen = puntos.find((p) => p.id === origenId) ?? puntos.find((p) => p.tipo === 'origen') ?? puntos[0] ?? null;
  const destino = puntos.find((p) => p.id === destinoId) ?? null;

  // ── Estado en vivo ──────────────────────────────────────────────────────
  const interior = estado?.interior;
  const n = interior?.inercial ?? {};
  const fijada = !!n.posicionFijada;
  const sensores = !!estado?.sensoresActivos;
  const guiando = !!interior?.navegando;
  const [calibrando, setCalibrando] = useState(false);

  // Rastro de posiciones (solo cuando se mueve > 30 cm).
  const [rastro, setRastro] = useState([]);
  useEffect(() => {
    if (!fijada || !Number.isFinite(n.x) || !Number.isFinite(n.y)) return;
    setRastro((r) => {
      const u = r[r.length - 1];
      if (u && Math.hypot(u.x - n.x, u.y - n.y) < 0.3) return r;
      return [...r, { x: n.x, y: n.y }].slice(-MAX_RASTRO);
    });
  }, [fijada, n.x, n.y]);

  // Medición de tramo.
  const [tramo, setTramo] = useState(null);
  const [ultimaCorreccion, setUltimaCorreccion] = useState(null);
  const tramoDist = tramo && Number.isFinite(n.x) ? Math.hypot(n.x - tramo.x, n.y - tramo.y) : null;
  const tramoPasos = tramo && Number.isFinite(n.pasos) ? n.pasos - tramo.pasos : null;

  // Últimos eventos del algoritmo.
  const [eventos, setEventos] = useState([]);
  useEffect(() => {
    if (!ultimoEvento) return;
    const hora = new Date().toTimeString().slice(0, 8);
    setEventos((e) => [{ hora, ev: ultimoEvento }, ...e].slice(0, 8));
  }, [ultimoEvento]);

  const anotar = (accion, datos = {}) =>
    RegistroCampo.anotar('lab', { accion, centro: centro?.nombre, zona: zona?.nombre, ...datos });

  // ── Acciones ────────────────────────────────────────────────────────────
  const prepararZona = useCallback(async () => {
    await aura.iniciar();
    if (centro && zona) await AuraService.seleccionarZona(centro.id, zona.id);
    if (!estado?.sensoresActivos) await AuraService.iniciarSensores();
  }, [aura, centro, zona, estado?.sensoresActivos]);

  const encender = async () => {
    await prepararZona();
    anotar('sensores_on');
    HapticsService.light();
  };

  const apagar = async () => {
    await AuraService.cancelarNavegacion();
    await AuraService.detenerSensores();
    anotar('sensores_off');
  };

  const fijarEnOrigen = async () => {
    if (!origen) return;
    await prepararZona();
    setCalibrando(true);
    AudioFeedbackService.speak(`Párate en ${origen.nombre}. Quédate quieto con el celular frente a ti. Calibrando.`);
    await esperar(CALIBRACION_MS);
    const ok = await AuraService.iniciarEn(origen.id);
    setCalibrando(false);
    setRastro([]);
    setTramo({ x: origen.x, y: origen.y, pasos: 0, nombre: origen.nombre });
    anotar('fijar_origen', { punto: origen.id, nombre: origen.nombre, ok });
    AudioFeedbackService.speak(ok ? 'Listo. Puedes caminar.' : 'No se pudo fijar la posición.');
    HapticsService.doublePulse();
  };

  const guiar = async () => {
    if (!destino || !centro || !zona) return;
    // Si ya hay posición fijada, la ruta sale desde donde estás (sin recalibrar).
    const r = await aura.guiar({
      centroId: centro.id,
      zonaId: zona.id,
      origenId: fijada ? null : origen?.id,
      destinoId: destino.id,
      calibrar: !fijada,
    });
    if (!fijada) setRastro([]);
    anotar('guiar', { destino: destino.id, nombre: destino.nombre, desdeActual: fijada, ok: !!r?.ok, motivo: r?.motivo ?? null });
    if (!r?.ok) AudioFeedbackService.speak(r?.detalle ?? 'No hay camino a ese punto.');
  };

  const cancelarGuia = async () => {
    await AuraService.cancelarNavegacion();
    anotar('cancelar_guia');
  };

  const estoyAqui = async (p) => {
    await prepararZona();
    // Solo hay "error" si ya había una posición estimada (sin fijar, x/y valen 0).
    const antes = fijada && Number.isFinite(n.x) ? { x: n.x, y: n.y } : null;
    const ok = await AuraService.confirmarPosicion(p.id);
    // Cuánto se había desviado la estimación: el dato clave de la prueba.
    const errorM = antes ? Math.hypot(antes.x - p.x, antes.y - p.y) : null;
    anotar('estoy_aqui', { punto: p.id, nombre: p.nombre, ok, estimado: antes, errorM, guiando });
    if (!ok) {
      HapticsService.heavy();
      AudioFeedbackService.speak('No se pudo corregir la posición.');
      return;
    }
    HapticsService.medium();
    setUltimaCorreccion({ nombre: p.nombre, errorM });
    if (!antes) {
      // Era el arranque: el seguimiento empieza aquí.
      setRastro([]);
      setTramo({ x: p.x, y: p.y, pasos: n.pasos ?? 0, nombre: p.nombre });
    }
    // Guiando con el algoritmo real, Kotlin ya está diciendo la nueva
    // indicación por su propia voz: hablar encima las superpone.
    if (guiando && esNativo) return;
    AudioFeedbackService.speak(
      antes
        ? `Corregido en ${p.nombre}. Error de ${errorM.toFixed(1)} metros.`
        : `Empiezo a seguirte desde ${p.nombre}.`
    );
  };

  // Un toque equivocado mueve la posición y puede enseñarle mal la zancada:
  // se pide confirmar.
  const pedirEstoyAqui = (p) =>
    Alert.alert('Estoy aquí', `¿Estás justo en ${p.nombre}?`, [
      { text: 'No', style: 'cancel' },
      { text: 'Sí, corregir', onPress: () => estoyAqui(p) },
    ]);

  const marcarTramo = () => {
    if (!Number.isFinite(n.x)) return;
    setTramo({ x: n.x, y: n.y, pasos: n.pasos ?? 0 });
    anotar('tramo_inicio', { x: n.x, y: n.y, pasos: n.pasos });
    HapticsService.light();
  };

  const cerrarTramo = () => {
    if (!tramo) return;
    anotar('tramo_fin', { distanciaApp: tramoDist, pasos: tramoPasos, factorZancada: n.factorZancada });
    AudioFeedbackService.speak(`La app midió ${f(tramoDist, 1)} metros en ${tramoPasos ?? 0} pasos.`);
  };

  // ── Vista ───────────────────────────────────────────────────────────────
  const texto = isDark ? COLORS.textDark : COLORS.text;
  const fondo = isDark ? COLORS.backgroundDark : COLORS.background;
  const ancho = width - 2 * SPACING.md;
  const rutaPuntos = interior?.ruta?.puntos ?? null;
  const actual = fijada && Number.isFinite(n.x) ? { x: n.x, y: n.y, rumbo: n.rumbo } : null;

  const Chip = ({ activo, children, onPress, label }) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!activo }}
      style={[styles.chip, activo && styles.chipActivo]}
    >
      <Text style={[styles.chipTxt, activo && { color: '#FFF' }]}>{children}</Text>
    </Pressable>
  );

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: fondo }]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={[styles.titulo, { color: texto }]} accessibilityRole="header">Prueba guía interior</Text>

        {/* Estado general */}
        <View style={styles.fila}>
          <Text style={[styles.pill, { backgroundColor: esNativo ? '#1B7F3B' : '#CC6600' }]}>
            {esNativo ? 'Algoritmo real' : 'Simulado (mock)'}
          </Text>
          <Text style={[styles.pill, { backgroundColor: sensores ? '#1B7F3B' : '#777' }]}>
            Sensores {sensores ? 'ON' : 'OFF'}
          </Text>
          <Text style={[styles.pill, { backgroundColor: fijada ? '#1B7F3B' : '#777' }]}>
            {calibrando ? 'Calibrando…' : fijada ? 'Ubicado' : 'Sin ubicar'}
          </Text>
          {guiando && <Text style={[styles.pill, { backgroundColor: COLORS.primary }]}>Guiando</Text>}
        </View>
        {!!error && <Text style={styles.error}>{error}</Text>}

        {/* Estación y zona */}
        {centros.length > 1 && (
          <View style={styles.fila}>
            {centros.map((c) => (
              <Chip key={c.id} activo={c.id === centro?.id} onPress={() => { setCentroId(c.id); setZonaId(null); setOrigenId(null); setDestinoId(null); }} label={`Estación ${c.nombre}`}>
                {c.nombre}
              </Chip>
            ))}
          </View>
        )}
        {centro?.zonas.length > 1 && (
          <View style={styles.fila}>
            {centro.zonas.map((z) => (
              <Chip key={z.id} activo={z.id === zona?.id} onPress={() => { setZonaId(z.id); setOrigenId(null); setDestinoId(null); }} label={`Zona ${z.nombre}`}>
                {z.nombre}
              </Chip>
            ))}
          </View>
        )}
        <Text style={[styles.sub, { color: texto }]}>
          {centro ? `${centro.nombre} · ${zona?.nombre ?? ''} · ${puntos.length} puntos` : 'No hay estaciones con mapa interior cargado.'}
        </Text>

        {/* Plano */}
        <MiniMapaInterior
          puntos={puntos}
          ruta={rutaPuntos}
          rastro={rastro}
          actual={actual}
          origenId={origen?.id}
          destinoId={destino?.id}
          ancho={ancho}
        />

        {/* Indicación actual */}
        {guiando && (
          <Pressable style={styles.indicacion} onPress={aura.repetirIndicacion} accessibilityRole="button" accessibilityHint="Toca para repetir">
            <Text style={styles.indicacionTxt}>{interior?.siguienteIndicacion?.texto ?? '…'}</Text>
            <Text style={styles.indicacionSub}>
              Siguiente en {f(interior?.distanciaASiguienteM, 1, ' m')} · faltan {f(interior?.restanteM, 1, ' m')} · error lateral {f(interior?.errorLateralM, 1, ' m')}
              {interior?.desviado ? ' · DESVIADO' : ''}
            </Text>
          </Pressable>
        )}
        {ultimaCorreccion && (
          <Text style={[styles.sub, { color: texto }]} accessibilityLiveRegion="polite">
            Última corrección: {ultimaCorreccion.nombre}
            {ultimaCorreccion.errorM != null ? ` · la app estaba a ${ultimaCorreccion.errorM.toFixed(1)} m` : ' · seguimiento iniciado aquí'}
          </Text>
        )}
        {interior?.llegada && <Text style={[styles.sub, { color: COLORS.success }]}>✓ Llegada detectada</Text>}

        {/* Datos en vivo */}
        <View style={styles.datos}>
          <Dato etiqueta="x (este)" valor={f(n.x, 2, ' m')} />
          <Dato etiqueta="y (norte)" valor={f(n.y, 2, ' m')} />
          <Dato etiqueta="Piso" valor={n.nivel ?? '—'} />
          <Dato etiqueta="z" valor={f(n.z, 2, ' m')} />
          <Dato etiqueta="Rumbo" valor={`${f(n.rumbo, 0, '°')} ${cardinal(n.rumbo)}`} />
          <Dato etiqueta="Brújula" valor={`${f(n.rumboCompas, 0, '°')} ${cardinal(n.rumboCompas)}`} alerta={n.campoPerturbado} />
          <Dato etiqueta="Pasos" valor={n.pasos ?? '—'} />
          <Dato etiqueta="Último paso" valor={f(n.longitudUltimoPaso, 2, ' m')} />
          <Dato etiqueta="Factor zancada" valor={f(n.factorZancada, 3)} />
          <Dato etiqueta="Barómetro" valor={n.tieneBarometro ? `sí · ${f(n.altitudRelativa, 2, ' m')}` : 'no tiene'} />
          <Dato etiqueta="Magnético" valor={n.campoPerturbado ? 'PERTURBADO' : 'ok'} alerta={n.campoPerturbado} />
          <Dato etiqueta="Cerca de" valor={interior?.puntoCercano ? `${interior.puntoCercano.nombre} (${f(interior.puntoCercano.distanciaM, 1, ' m')})` : '—'} />
        </View>

        {/* Acciones */}
        <View style={styles.fila}>
          {!sensores ? (
            <Boton titulo="Encender sensores" onPress={encender} hint="Empieza a contar pasos y rumbo, sin fijar posición" />
          ) : (
            <Boton titulo="Apagar sensores" onPress={apagar} color="#555" />
          )}
          <Boton
            titulo={calibrando ? 'Calibrando…' : `Fijar en ${origen?.nombre ?? 'origen'}`}
            onPress={fijarEnOrigen}
            deshabilitado={!origen || calibrando}
            color="#1B7F3B"
            hint="Párate en ese punto. Calibra 3 segundos y arranca el seguimiento ahí."
          />
        </View>
        <View style={styles.fila}>
          <Boton
            titulo={destino ? `Guiar a ${destino.nombre}` : 'Elige un destino abajo'}
            onPress={guiar}
            deshabilitado={!destino || calibrando}
            hint={fijada ? 'La ruta sale desde tu posición actual' : 'Calibra en el origen y guía'}
          />
          {guiando && <Boton titulo="Cancelar guía" onPress={cancelarGuia} color="#B3261E" />}
        </View>

        {/* Medición de tramo */}
        <Text style={[styles.seccion, { color: texto }]}>Medir un tramo</Text>
        <Text style={[styles.ayuda, { color: texto }]}>
          Marca inicio, camina una distancia medida con wincha (p. ej. 10 m en línea recta) y compara.
        </Text>
        <View style={styles.fila}>
          <Boton titulo="Marcar inicio" onPress={marcarTramo} deshabilitado={!fijada} color="#555" />
          <Boton titulo="Leer resultado" onPress={cerrarTramo} deshabilitado={!tramo} color="#555" />
        </View>
        {tramo && (
          <Text style={[styles.sub, { color: texto }]}>
            Desde {tramo.nombre ?? 'la marca'}: {f(tramoDist, 2, ' m')} en {tramoPasos ?? 0} pasos
            {tramoPasos > 0 && Number.isFinite(tramoDist) ? ` (≈ ${(tramoDist / tramoPasos).toFixed(2)} m/paso)` : ''}
          </Text>
        )}

        {/* Puntos del mapa */}
        <Text style={[styles.seccion, { color: texto }]}>Puntos de la zona</Text>
        {puntos.map((p) => (
          <View key={p.id} style={[styles.punto, { backgroundColor: isDark ? COLORS.cardBgDark : '#F4F6FA' }]}>
            <Text style={[styles.puntoNombre, { color: texto }]}>{p.nombre}</Text>
            <Text style={styles.puntoSub}>
              {p.tipo} · x {f(p.x, 1)} · y {f(p.y, 1)} · piso {p.nivel ?? 0}
              {fijada && Number.isFinite(n.x) ? ` · a ${Math.hypot(n.x - p.x, n.y - p.y).toFixed(1)} m` : ''}
            </Text>
            <View style={styles.fila}>
              <Chip activo={p.id === origen?.id} onPress={() => setOrigenId(p.id)} label={`Usar ${p.nombre} como origen`}>Origen</Chip>
              <Chip activo={p.id === destino?.id} onPress={() => setDestinoId(p.id)} label={`Usar ${p.nombre} como destino`}>Destino</Chip>
              <Chip onPress={() => pedirEstoyAqui(p)} label={`Estoy aquí: ${p.nombre}`}>Estoy aquí</Chip>
            </View>
          </View>
        ))}

        {/* Eventos */}
        <Text style={[styles.seccion, { color: texto }]}>Últimos avisos del algoritmo</Text>
        {eventos.length === 0 && <Text style={[styles.ayuda, { color: texto }]}>Todavía ninguno.</Text>}
        {eventos.map(({ hora, ev }, i) => (
          <Text key={`${hora}-${i}`} style={[styles.evento, { color: texto }]}>
            {hora} · {ev.evento}{ev.texto ? `: ${ev.texto}` : ''}
          </Text>
        ))}

        <View style={{ height: SPACING.md }} />
        <Boton titulo="Volver" onPress={() => navigation.goBack()} color="#555" />
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { padding: SPACING.md, gap: SPACING.sm },
  titulo: { fontSize: 30, fontWeight: 'bold' },
  sub: { fontSize: 17 },
  seccion: { fontSize: 22, fontWeight: 'bold', marginTop: SPACING.sm },
  ayuda: { fontSize: 16, opacity: 0.8 },
  error: { fontSize: 16, color: COLORS.error },
  fila: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.xs },
  pill: { color: '#FFF', fontWeight: 'bold', fontSize: 15, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 99, overflow: 'hidden' },
  boton: { flexGrow: 1, minHeight: 56, paddingHorizontal: SPACING.sm, borderRadius: BORDER_RADIUS.md, alignItems: 'center', justifyContent: 'center' },
  botonTxt: { color: '#FFF', fontWeight: 'bold', fontSize: 18, textAlign: 'center' },
  indicacion: { backgroundColor: COLORS.primaryLight, borderRadius: BORDER_RADIUS.md, padding: SPACING.sm, borderLeftWidth: 6, borderLeftColor: COLORS.primary },
  indicacionTxt: { fontSize: 20, fontWeight: 'bold', color: COLORS.text },
  indicacionSub: { fontSize: 15, color: COLORS.textSecondary, marginTop: 4 },
  datos: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.xs },
  dato: { width: '48%', backgroundColor: '#EEF1F6', borderRadius: 8, padding: 8 },
  datoEtq: { fontSize: 13, color: '#555' },
  datoVal: { fontSize: 19, fontWeight: 'bold', color: '#111' },
  punto: { borderRadius: BORDER_RADIUS.md, padding: SPACING.sm, gap: 4 },
  puntoNombre: { fontSize: 19, fontWeight: 'bold' },
  puntoSub: { fontSize: 14, color: '#666' },
  chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: 22, backgroundColor: COLORS.primaryLight, justifyContent: 'center' },
  chipActivo: { backgroundColor: COLORS.primary },
  chipTxt: { fontSize: 16, fontWeight: 'bold', color: COLORS.primary },
  evento: { fontSize: 14 },
});

export default PruebaInteriorScreen;
