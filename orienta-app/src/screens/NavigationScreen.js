import React, { useEffect, useRef, useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  AccessibilityInfo,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HapticsService } from '../services/haptics/HapticsService';
import { useSelector } from 'react-redux';
import { useNavigationLogic } from '../hooks/useNavigation';
import { useArrivalDetection } from '../hooks/useArrivalDetection';
import { useBluetoothStatus } from '../hooks/useBluetoothStatus';
import { useNetworkState } from '../hooks/useNetworkState';
import MapViewer from '../components/navigation/MapViewer';
import ArrivalAlert from '../components/navigation/ArrivalAlert';
import RouteStepIndicator from '../components/navigation/RouteStepIndicator';
import OfflineIndicator from '../components/common/OfflineIndicator';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import { COLORS, SPACING, TYPOGRAPHY, BORDER_RADIUS, SHADOW } from '../utils/constants';
import { formatDistance } from '../utils/formatters';
import ROUTE_SHAPES from '../data/shapes.json';
import { useAura } from '../hooks/useAura';
import { planAnden } from '../services/aura/auraEstaciones';
import LocationService, { GPS_SIMULADO } from '../services/location/LocationService';
import AuraService from '../services/aura/AuraService';
import RegistroCampo from '../services/registro/RegistroCampo';
import MarcasDePrueba from '../components/navigation/MarcasDePrueba';

// ── Patrones hápticos ────────────────────────────────────────────────────────
const hapticCrescendo = () => HapticsService.crescendo();
const hapticLongPulse = () => HapticsService.longPulse();
const hapticTriple = () => HapticsService.triple();

// ── Indicador de estado (BT / GPS / Offline) ────────────────────────────────
const StatusIndicator = ({ label, active, color }) => (
  <View
    style={styles.indicator}
    accessible={false}
    importantForAccessibility="no-hide-descendants"
  >
    <View style={[styles.indicatorDot, { backgroundColor: active ? color : COLORS.textSecondary }]} />
    <Text style={[styles.indicatorText, { color: active ? color : COLORS.textSecondary }]}>
      {label}
    </Text>
  </View>
);

// ── Pantalla principal ───────────────────────────────────────────────────────
const NavigationScreen = ({ navigation, route: navRoute }) => {
  const { height } = useWindowDimensions();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  const selectedRoute = navRoute.params?.route;
  const station       = navRoute.params?.station;
  const shapeCoords   = selectedRoute?.id ? (ROUTE_SHAPES[selectedRoute.id] ?? null) : null;

  const isOffline = useSelector((s) => s.ui.isOffline);
  const { isConnected: btConnected, habilitado: btHabilitado } = useBluetoothStatus();
  const { location } = useSelector((s) => s.gps);

  useNetworkState();

  // ── Guía interior AURA hasta el andén (solo si la estación tiene mapa) ────
  const aura = useAura();
  const planInterior = planAnden(aura.opciones, station, selectedRoute?.sentido, selectedRoute);
  const guiaInterior = aura.estado?.interior;
  const guiandoInterior = !!guiaInterior?.navegando;
  const puntoCercano = guiaInterior?.puntoCercano ?? null;

  const handleGuiarAnden = useCallback(async () => {
    if (!planInterior) return;
    await HapticsService.doublePulse();
    const r = await aura.guiar(planInterior);
    if (!r?.ok) AudioFeedbackService.speak(r?.detalle ?? 'No se pudo calcular la guía dentro de la estación.');
  }, [aura, planInterior]);

  const handleEstoyAqui = useCallback(async () => {
    if (!puntoCercano) return;
    await HapticsService.medium();
    aura.confirmarPosicion(puntoCercano.id);
    AudioFeedbackService.speak(`Posición corregida en ${puntoCercano.nombre}.`);
  }, [aura, puntoCercano]);

  const nombreLinea = selectedRoute?.spokenName ?? `Línea ${selectedRoute?.line ?? ''}`;

  const { stopsWithCoords, destination } = useNavigationLogic(selectedRoute);

  // GPS simulado (solo pruebas): que recorra ESTA ruta y no siempre la Línea A.
  useEffect(() => {
    LocationService.simularRecorrido(stopsWithCoords.map((s) => s.coords));
    return () => LocationService.terminarSimulacion();
  }, [stopsWithCoords]);
  const { navStatus, distanceToNext, currentStopIndex, advanceStop } =
    useArrivalDetection(stopsWithCoords);

  // Pantalla apagada / celular en el bolsillo: mientras dure el viaje, un
  // servicio en primer plano (notificación "ORIENTA — viaje en curso") hace que
  // Android siga entregando GPS y que los avisos de parada sigan sonando.
  useEffect(() => {
    if (GPS_SIMULADO) return undefined;
    AuraService.mantenerEnSegundoPlano(`Hacia ${destination?.name ?? 'tu destino'}`)
      .then((ok) => RegistroCampo.anotar('segundo_plano', { activo: !!ok }))
      .catch((e) => RegistroCampo.error('segundo_plano', e));
    return () => {
      AuraService.liberarSegundoPlano().catch(() => {});
      RegistroCampo.anotar('segundo_plano', { activo: false });
    };
  }, [destination?.name]);

  // Registro de prueba: qué ruta se eligió y con qué coordenadas de paradas.
  useEffect(() => {
    if (!stopsWithCoords.length) return undefined;
    RegistroCampo.anotar('nav_inicio', {
      rutaId: selectedRoute?.id ?? null,
      linea: selectedRoute?.line ?? null,
      nombre: selectedRoute?.name ?? null,
      sentido: selectedRoute?.sentido ?? null,
      desde: station?.name ?? null,
      hacia: destination?.name ?? null,
      transbordo: selectedRoute?.transbordo ?? null,
      paradas: stopsWithCoords.map((s) => [s.name, s.coords?.latitude ?? null, s.coords?.longitude ?? null]),
      guiaInterior: planInterior
        ? { centroId: planInterior.centroId, origenId: planInterior.origenId, destinoId: planInterior.destinoId, anden: planInterior.anden?.nombre }
        : null,
    });
    return () => {
      RegistroCampo.anotar('nav_fin', { rutaId: selectedRoute?.id ?? null });
      RegistroCampo.guardarAhora();
    };
  }, [stopsWithCoords]); // eslint-disable-line react-hooks/exhaustive-deps

  const [showAlert, setShowAlert] = useState(false);
  const [alertDismissed, setAlertDismissed] = useState(false);
  const prevNavStatusRef = useRef('in_route');
  const prevStopIndexRef = useRef(1); // useArrivalDetection arranca en la parada 1

  // ── Reacciona a cambios de estado ─────────────────────────────────────────
  useEffect(() => {
    if (navStatus === prevNavStatusRef.current) return;
    prevNavStatusRef.current = navStatus;

    if (navStatus === 'approaching') {
      hapticCrescendo();
      AudioFeedbackService.speak(
        `Aproximándote a ${destination?.name ?? 'tu destino'}. ${
          distanceToNext ? formatDistance(distanceToNext) + ' restantes.' : ''
        }`
      );
      setAlertDismissed(false);
      setShowAlert(true);
    } else if (navStatus === 'arrived') {
      hapticLongPulse();
      AudioFeedbackService.speak(`¡Llegaste! Esta es tu parada: ${destination?.name ?? 'destino'}`);
      setAlertDismissed(false);
      setShowAlert(true);
    }
  }, [navStatus, destination, distanceToNext]);

  // ── Reacciona a avance de parada ──────────────────────────────────────────
  useEffect(() => {
    if (currentStopIndex === prevStopIndexRef.current) return;
    prevStopIndexRef.current = currentStopIndex;
    // Si ya llegó, no pisar el "¡Llegaste!" con otro aviso.
    if (navStatus === 'arrived') return;
    // Si ya se anunció "Aproximándote a tu destino", no repetirlo encima.
    if (navStatus === 'approaching' && currentStopIndex === stopsWithCoords.length - 1) return;

    const nextStop = stopsWithCoords[currentStopIndex];
    if (nextStop) {
      hapticTriple();
      const t = selectedRoute?.transbordo;
      const esTransbordo = t && nextStop.name === t.name;
      const esDestino = currentStopIndex === stopsWithCoords.length - 1;
      AudioFeedbackService.speak(
        esTransbordo
          ? `Próxima parada: ${nextStop.name}. Bájate ahí y cambia a ${t.lineaSiguiente}.`
          : esDestino
          ? `Próxima parada: ${nextStop.name}. Es tu destino, prepárate para bajar.`
          : `Próxima parada: ${nextStop.name}`
      );
    }
  }, [currentStopIndex, stopsWithCoords, selectedRoute, navStatus]);

  // ── Reacciona a pérdida de BT ─────────────────────────────────────────────
  useEffect(() => {
    if (btHabilitado && !btConnected) {
      AudioFeedbackService.speak('Dispositivo Bluetooth desconectado. Modo local activado.');
    }
  }, [btConnected, btHabilitado]);

  const handleDismissAlert = useCallback(() => {
    setShowAlert(false);
    setAlertDismissed(true);
  }, []);

  const handleChangeStation = useCallback(async () => {
    await HapticsService.light();
    AudioFeedbackService.anunciar('Volviendo para cambiar estación');
    navigation.goBack();
  }, [navigation]);

  const routeColor = selectedRoute?.color ?? COLORS.primary;
  const nextStop = stopsWithCoords[currentStopIndex];
  const stopsLeft = stopsWithCoords.length - currentStopIndex - 1;
  const overlayHeight = height * 0.42;

  // Announce screen on entry — delay to ensure screen is fully rendered
  useEffect(() => {
    const transbordo = selectedRoute?.transbordo
      ? ` Haz transbordo en ${selectedRoute.transbordo.name} a ${selectedRoute.transbordo.lineaSiguiente}.`
      : '';
    const guia = planInterior ? ' Si quieres, toca Guíame al andén.' : '';
    const msg = `Navegación activa. ${nombreLinea}, desde ${station?.name ?? ''} hacia ${destination?.name ?? ''}. ${Math.max(stopsWithCoords.length - 1, 0)} paradas.${transbordo}${guia}`;
    const t = setTimeout(() => AudioFeedbackService.anunciar(msg), 300);
    return () => clearTimeout(t); // si sale enseguida, que no hable fuera de la pantalla
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <SafeAreaView style={[styles.root, isDark && styles.rootDark]} edges={['top']}>

      {/* ── MAPA — capa base, llena toda la pantalla ────────────────────── */}
      {/* El mapa es para quien ve: para TalkBack se oculta (su información
          está en el panel de abajo y si no, TalkBack se mete en el mapa web). */}
      <View style={StyleSheet.absoluteFillObject} importantForAccessibility="no-hide-descendants">
        <MapViewer
          stops={stopsWithCoords}
          shapeCoords={shapeCoords}
          currentPosition={location}
          routeColor={routeColor}
          currentStopIndex={currentStopIndex}
        />
      </View>

      {/* ── UI LAYER — sobre el mapa, toca a través del vacío ───────────── */}
      <View style={[styles.container, { pointerEvents: 'box-none' }]}>

        {/* ── STATUS BAR FLOTANTE ─────────────────────────────────────────── */}
        <View
          style={[styles.statusBar, { backgroundColor: isDark ? 'rgba(20,20,40,0.95)' : 'rgba(255,255,255,0.92)' }]}
          accessible={true}
          accessibilityLabel={`${btHabilitado ? `Conexión Bluetooth ${btConnected ? 'activa' : 'inactiva'}. ` : ''}GPS ${location ? 'activo' : 'inactivo'}.`}
          accessibilityHint="Sistema de navegación"
        >
          {btHabilitado && <StatusIndicator label="BT" active={btConnected} color="#00AAFF" />}
          <StatusIndicator label="GPS" active={!!location} color={COLORS.success} />
          {btHabilitado && !btConnected && (
            <Text
              style={styles.btWarning}
              accessible={false}
              importantForAccessibility="no"
            >
              Modo local
            </Text>
          )}
          {isOffline && (
            <View
              style={styles.offlinePill}
              accessible={false}
              importantForAccessibility="no-hide-descendants"
            >
              <Text style={styles.offlinePillText}>⚠ Sin red</Text>
            </View>
          )}
        </View>

        {/* Orden para TalkBack: estado → ruta y próxima parada → guía al
            andén → botones. (En pantalla el panel sigue abajo: es absoluto.) */}
        {/* ── OVERLAY INFERIOR ───────────────────────────────────────────── */}
        <View style={[styles.overlay, { height: overlayHeight, backgroundColor: isDark ? 'rgba(20,20,40,0.97)' : 'rgba(255,255,255,0.96)' }]}>

          {/* Ruta principal */}
          <View
            style={styles.routeHeader}
            accessible={true}
            accessibilityLabel={`${nombreLinea}, ${station?.name ?? ''} hacia ${destination?.name ?? ''}`}
            accessibilityHint={`Estás a ${stopsLeft} ${stopsLeft === 1 ? 'parada' : 'paradas'} de tu destino`}
          >
            <View
              style={[styles.lineBadge, { backgroundColor: routeColor }]}
              accessible={false}
              importantForAccessibility="no-hide-descendants"
            >
              <Text style={styles.lineBadgeText} numberOfLines={1} adjustsFontSizeToFit>
                {selectedRoute?.spokenName ? selectedRoute.line : `L${selectedRoute?.line ?? ''}`}
              </Text>
            </View>
            <View
              style={styles.routeInfo}
              accessible={false}
              importantForAccessibility="no-hide-descendants"
            >
              <Text style={[styles.routeTitle, { color: isDark ? COLORS.textDark : COLORS.text }]} numberOfLines={1}>
                {selectedRoute?.name ?? 'Ruta'}
              </Text>
              <Text style={[styles.routeSub, { color: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary }]} numberOfLines={1}>
                {station?.name} → {destination?.name}
              </Text>
            </View>
            {typeof distanceToNext === 'number' && (
              <Text
                style={[styles.distanceBadge, isDark && { color: COLORS.primaryOnDark }]}
                accessible={false}
                importantForAccessibility="no"
              >
                {formatDistance(distanceToNext)}
              </Text>
            )}
          </View>

          {/* Próxima parada resaltada */}
          {nextStop && (
            <View
              style={[styles.nextStopRow, { borderLeftColor: routeColor }]}
              accessible={true}
              accessibilityRole="text"
              accessibilityLabel={
                stopsLeft > 0
                  ? `Próxima parada: ${nextStop.name}. Faltan ${stopsLeft} ${stopsLeft === 1 ? 'parada' : 'paradas'}.`
                  : `Próxima parada: ${nextStop.name}. Destino final.`
              }
            >
              <Text style={[styles.nextStopLabel, { color: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary }]} accessible={false} importantForAccessibility="no">Próxima</Text>
              <Text style={[styles.nextStopName, { color: isDark ? COLORS.textDark : routeColor }]} accessible={false} importantForAccessibility="no">{nextStop.name}</Text>
              <Text style={[styles.stopsLeft, { color: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary }]} accessible={false} importantForAccessibility="no">
                {stopsLeft > 0 ? `${stopsLeft} parada${stopsLeft > 1 ? 's' : ''} más` : 'Destino final'}
              </Text>
            </View>
          )}

          {/* Indicador de pasos horizontal */}
          <RouteStepIndicator
            stops={stopsWithCoords}
            currentIndex={currentStopIndex}
            routeColor={routeColor}
          />
        </View>

        {/* ── GUÍA INTERIOR AURA (andén) ──────────────────────────────────── */}
        {planInterior && !guiandoInterior && !guiaInterior?.llegada && (
          <TouchableOpacity
            style={[styles.auraBtn, { backgroundColor: routeColor }]}
            onPress={handleGuiarAnden}
            accessibilityRole="button"
            accessibilityLabel={`Guíame al andén. ${planInterior.anden.nombre}`}
            accessibilityHint="Tócalo parado en la entrada de la estación: ese será tu punto de partida. Te guía por voz hasta donde se toma el bus."
          >
            <Text style={styles.auraBtnText} importantForAccessibility="no">🧭 Guíame al andén</Text>
          </TouchableOpacity>
        )}
        {guiandoInterior && (
          <TouchableOpacity
            style={[styles.auraCard, { backgroundColor: isDark ? COLORS.cardBgDark : '#FFFFFF', borderLeftColor: routeColor }]}
            onPress={aura.repetirIndicacion}
            accessibilityRole="button"
            accessibilityLabel={`${guiaInterior?.siguienteIndicacion?.texto ?? 'Siguiendo la ruta'}. ${
              guiaInterior?.restanteM != null ? `Faltan ${Math.round(guiaInterior.restanteM)} metros.` : ''
            }`}
            accessibilityHint="Toca para repetir la indicación"
          >
            <Text style={[styles.auraCardText, { color: isDark ? COLORS.textDark : COLORS.text }]} importantForAccessibility="no">
              {guiaInterior?.siguienteIndicacion?.texto ?? 'Siguiendo la ruta…'}
            </Text>
            {guiaInterior?.restanteM != null && (
              <Text style={styles.auraCardSub} importantForAccessibility="no">
                Faltan {Math.round(guiaInterior.restanteM)} m · toca para repetir
              </Text>
            )}
          </TouchableOpacity>
        )}

        {/* ── BOTÓN "ESTOY AQUÍ" — corrección de deriva interior ─────────── */}
        {guiandoInterior && puntoCercano && (
          <TouchableOpacity
            style={[
              styles.estoyAquiBtn,
              { bottom: overlayHeight + SPACING.lg, backgroundColor: isDark ? COLORS.cardBgDark : '#FFFFFF' },
            ]}
            onPress={handleEstoyAqui}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={`Estoy aquí en ${puntoCercano.nombre}. Toca para corregir tu posición.`}
            accessibilityHint="Úsalo solo cuando estés parado sobre este punto conocido"
          >
            <Text style={styles.estoyAquiBtnText} importantForAccessibility="no">📍 Estoy aquí</Text>
            <Text style={styles.estoyAquiBtnSub} importantForAccessibility="no">{puntoCercano.nombre}</Text>
          </TouchableOpacity>
        )}

        {/* ── BOTONES DE PRUEBA (solo con FEATURES.registroCampo) ───────── */}
        {RegistroCampo.activo && (
          <MarcasDePrueba
            bottom={overlayHeight + SPACING.lg}
            contexto={{
              proxima: nextStop?.name ?? null,
              indice: currentStopIndex,
              estado: navStatus,
              distDestinoM: typeof distanceToNext === 'number' ? Math.round(distanceToNext) : null,
              lat: location?.latitude ?? null,
              lng: location?.longitude ?? null,
              prec: location?.accuracy ?? null,
              interior: guiandoInterior
                ? {
                    x: aura.estado?.interior?.inercial?.x ?? null,
                    y: aura.estado?.interior?.inercial?.y ?? null,
                    cercano: aura.estado?.interior?.puntoCercano?.nombre ?? null,
                  }
                : null,
            }}
          />
        )}

        {/* ── BOTÓN FLOTANTE (Bajarme en otra) ───────────────────────────── */}
        <TouchableOpacity
          style={[styles.floatingBtn, { bottom: overlayHeight + SPACING.lg, backgroundColor: isDark ? COLORS.cardBgDark : '#FFFFFF' }]}
          onPress={handleChangeStation}
          accessible={true}
          accessibilityLabel="Bajarme en otra estación"
          accessibilityHint="Vuelve a la pantalla anterior para cambiar de estación"
          accessibilityRole="button"
        >
          <Text style={[styles.floatingBtnText, isDark && { color: COLORS.primaryOnDark }]} accessible={false} importantForAccessibility="no">
            ⇄ Bajarme en otra
          </Text>
        </TouchableOpacity>

      </View>

      {/* ── ALERTA DE LLEGADA/APROXIMACIÓN (fuera del container) ─────────── */}
      {showAlert && !alertDismissed && (
        <ArrivalAlert
          status={navStatus}
          stationName={destination?.name ?? ''}
          distanceMeters={distanceToNext}
          onDismiss={handleDismissAlert}
        />
      )}
    </SafeAreaView>
  );
};

// ── Estilos ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  rootDark: { backgroundColor: '#0A0A14' },
  container: { flex: 1 },

  // Status bar
  statusBar: {
    position: 'absolute',
    top: SPACING.sm,
    left: SPACING.md,
    right: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderRadius: BORDER_RADIUS.lg,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    gap: SPACING.md,
    zIndex: 10,
    ...SHADOW.md,
  },
  indicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  indicatorDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  indicatorText: {
    fontSize: 20,
    fontWeight: '700',
  },
  btWarning: {
    fontSize: 19,
    color: COLORS.warning,
    fontWeight: '700',
    marginLeft: 'auto',
  },
  offlinePill: {
    backgroundColor: COLORS.offlineBg,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 4,
    borderRadius: 99,
    marginLeft: 'auto',
  },
  offlinePillText: {
    fontSize: 19,
    color: COLORS.offline,
    fontWeight: '700',
  },

  // Floating button
  floatingBtn: {
    position: 'absolute',
    right: SPACING.lg,
    backgroundColor: '#FFFFFF',
    borderRadius: BORDER_RADIUS.lg,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    ...SHADOW.lg,
    zIndex: 10,
  },
  auraBtn: {
    position: 'absolute',
    top: 96,
    left: SPACING.md,
    right: SPACING.md,
    minHeight: 72,
    borderRadius: BORDER_RADIUS.lg,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    ...SHADOW.lg,
  },
  auraBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 24,
  },
  auraCard: {
    position: 'absolute',
    top: 96,
    left: SPACING.md,
    right: SPACING.md,
    borderRadius: BORDER_RADIUS.lg,
    borderLeftWidth: 6,
    padding: SPACING.md,
    zIndex: 10,
    ...SHADOW.lg,
  },
  auraCardText: {
    fontSize: 24,
    fontWeight: 'bold',
    lineHeight: 32,
  },
  auraCardSub: {
    fontSize: 18,
    color: COLORS.textSecondary,
    marginTop: 4,
  },
  floatingBtnText: {
    color: COLORS.primary,
    fontWeight: 'bold',
    fontSize: 22,
  },
  estoyAquiBtn: {
    position: 'absolute',
    left: SPACING.lg,
    borderRadius: BORDER_RADIUS.lg,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    alignItems: 'center',
    zIndex: 10,
    ...SHADOW.lg,
  },
  estoyAquiBtnText: {
    color: COLORS.primary,
    fontWeight: 'bold',
    fontSize: 24,
  },
  estoyAquiBtnSub: {
    fontSize: 18,
    color: COLORS.textSecondary,
    marginTop: 2,
  },

  // Overlay inferior
  overlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.lg,
    ...SHADOW.xl,
  },

  routeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    gap: SPACING.sm,
  },
  lineBadge: {
    width: 44,
    height: 44,
    borderRadius: BORDER_RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  lineBadgeText: {
    color: '#FFF',
    fontWeight: 'bold',
    fontSize: 22,
  },
  routeInfo: { flex: 1 },
  routeTitle: {
    fontSize: 28,
    fontWeight: 'bold',
  },
  routeSub: {
    fontSize: 21,
  },
  distanceBadge: {
    fontSize: 24,
    fontWeight: 'bold',
    color: COLORS.primary,
  },

  nextStopRow: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.md,
    paddingLeft: SPACING.md,
    borderLeftWidth: 3,
    gap: 2,
  },
  nextStopLabel: {
    fontSize: 19,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    fontWeight: '600',
  },
  nextStopName: {
    fontSize: 30,
    fontWeight: 'bold',
  },
  stopsLeft: {
    fontSize: 20,
    fontWeight: '600',
  },
});

export default NavigationScreen;
