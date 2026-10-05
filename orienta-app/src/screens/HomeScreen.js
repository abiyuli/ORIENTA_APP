import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Modal,
  Image,
  useColorScheme,
  AccessibilityInfo,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSelector, useDispatch } from 'react-redux';
import { loadFavorites } from '../redux/slices/favoritesSlice';
import { StorageService } from '../services/storage/StorageService';
import { HapticsService } from '../services/haptics/HapticsService';
import { useGPS } from '../hooks/useGPS';
import { useNetworkState } from '../hooks/useNetworkState';
import AccessibleButton from '../components/common/AccessibleButton';
import LoadingSpinner from '../components/common/LoadingSpinner';
import OfflineIndicator from '../components/common/OfflineIndicator';
import StationPicker from '../components/forms/StationPicker';
import { COLORS, TYPOGRAPHY, SPACING, BORDER_RADIUS, SHADOW } from '../utils/constants';
import { FEATURES } from '../config/appConfig';
import { formatDistance } from '../utils/formatters';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import { lineasEnEstacion, enumerar, ESTACIONES } from '../services/routing/RoutePlanner';

/** "Pasan las líneas Regular A y Expreso 9." */
const fraseLineas = (stationId) => {
  const nombres = lineasEnEstacion(stationId).map((l) => l.nombre);
  if (!nombres.length) return '';
  return nombres.length === 1 ? `Pasa la línea ${nombres[0]}.` : `Pasan las líneas ${enumerar(nombres)}.`;
};

const FAVORITES_KEY = '@orienta:favorites';

const HomeScreen = ({ navigation }) => {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const dispatch = useDispatch();

  const [pickedStation, setPickedStation] = useState(null);
  const [showPicker, setShowPicker] = useState(false);

  const { nearestStation, loading, error, retry } = useGPS();
  useNetworkState();
  const isOffline = useSelector((s) => s.ui.isOffline);
  const favoriteItems = useSelector((s) => s.favorites.items);

  // Carga favoritos guardados
  useEffect(() => {
    StorageService.get(FAVORITES_KEY).then((saved) => {
      if (saved?.length) dispatch(loadFavorites(saved));
    });
  }, [dispatch]);

  const bgColor = isDark ? COLORS.backgroundDark : COLORS.background;
  const textColor = isDark ? COLORS.textDark : COLORS.text;

  // Al abrir la app: se autoelige la estación más cercana y se lee UNA vez.
  const bienvenidaDadaRef = useRef(false);
  useEffect(() => {
    if (loading || !nearestStation || bienvenidaDadaRef.current) return;
    bienvenidaDadaRef.current = true;
    const distancia = nearestStation.distance ? `, a ${formatDistance(nearestStation.distance)}` : '';
    const msg =
      `ORIENTA. Bienvenido. Tu estación más cercana es ${nearestStation.name}${distancia}. ` +
      `${fraseLineas(nearestStation.id)} Toca la estación para elegir tu destino.`;
    // Antes: voz de la app + anuncio de TalkBack → con TalkBack se oía dos veces.
    AudioFeedbackService.anunciar(msg);
  }, [loading, nearestStation]);

  const activeStation = pickedStation ?? nearestStation;
  const lineasActivas = activeStation ? lineasEnEstacion(activeStation.id) : [];

  const handleSelectRoute = async () => {
    if (!activeStation) return;
    await HapticsService.light();
    navigation.navigate('SelectRoute', { station: activeStation });
  };

  const handleChangeStation = () => {
    setShowPicker(true);
    AudioFeedbackService.anunciar('Selecciona una estación de la lista');
  };

  const handlePickStation = (station) => {
    setPickedStation(station);
    setShowPicker(false);
    const msg = `Estación seleccionada: ${station.name}. ${fraseLineas(station.id)} Toca la estación para elegir tu destino.`;
    AudioFeedbackService.anunciar(msg);
  };

  const handleNavigateFavorite = async (fav) => {
    await HapticsService.medium();
    AudioFeedbackService.speak(`Navegando. ${fav.route.spokenName ?? `Línea ${fav.route.line}`} desde ${fav.station.name}${fav.route.destino ? ` hasta ${fav.route.destino.name}` : ''}`);
    navigation.navigate('Navigation', { route: fav.route, station: fav.station });
  };

  const canProceed = !!activeStation;

  if (loading) {
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: bgColor }]}>
        <LoadingSpinner message="Buscando estación más cercana..." />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: bgColor }]}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
      >
        {/* ── Encabezado ── */}
        <View style={styles.header}>
          <View style={styles.headerRow}>
            <Image
              source={require('../../assets/logo.png')}
              style={styles.logo}
              resizeMode="contain"
              accessible={false}
              importantForAccessibility="no"
            />
            <Text
              style={[styles.title, { color: textColor }]}
              accessible={true}
              accessibilityLabel="ORIENTA — Aplicación de navegación para transporte público"
              accessibilityRole="header"
            >
              ORIENTA
            </Text>
          </View>
          <Text
            style={[styles.subtitle, { color: textColor }]}
            accessible={true}
            accessibilityLabel="Bienvenido. Selecciona tu estación para comenzar."
            accessibilityRole="text"
          >
            Bienvenido
          </Text>
        </View>

        {/* ── Tarjeta estación activa ── */}
        {activeStation ? (
          <TouchableOpacity
            style={[styles.stationCard, { backgroundColor: isDark ? COLORS.primaryLightDark : COLORS.primaryLight }]}
            onPress={handleSelectRoute}
            activeOpacity={0.8}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={`Estación ${activeStation.name}${
              activeStation.distance ? `, a ${formatDistance(activeStation.distance)} de tu ubicación` : ', seleccionada manualmente'
            }. ${fraseLineas(activeStation.id)}`}
            accessibilityHint="Toca para elegir tu destino y ver qué líneas tomar"
          >
            <Text style={styles.stationName} accessible={false} importantForAccessibility="no">{activeStation.name}</Text>
            {activeStation.distance ? (
              <Text style={[styles.stationDistance, { color: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary }]} accessible={false} importantForAccessibility="no">
                A {formatDistance(activeStation.distance)} de tu ubicación
              </Text>
            ) : (
              <Text style={[styles.stationDistance, { color: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary }]} accessible={false} importantForAccessibility="no">Seleccionada manualmente</Text>
            )}
            <View style={styles.linesRow} accessible={false} importantForAccessibility="no-hide-descendants">
              {lineasActivas.map((l) => (
                <View key={l.id} style={[styles.lineChip, { backgroundColor: l.color }]}>
                  <Text style={styles.lineChipText}>{l.codigo}</Text>
                </View>
              ))}
            </View>
            <Text style={[styles.stationCta, { color: isDark ? COLORS.primaryOnDark : COLORS.primary }]} accessible={false} importantForAccessibility="no">
              Toca aquí para elegir tu destino ▶
            </Text>
          </TouchableOpacity>
        ) : null}

        {/* ── Error GPS ── */}
        {error ? (
          <View style={styles.errorCard}>
            {/* El contenedor NO es accesible: si lo fuera, TalkBack no podría
                llegar al botón Reintentar que está dentro. */}
            <Text
              style={styles.errorText}
              accessibilityRole="alert"
              accessibilityLabel={`Error: ${error}`}
              accessibilityLiveRegion="assertive"
            >
              {error}
            </Text>
            <AccessibleButton
              label="Reintentar"
              hint="Vuelve a buscar tu ubicación GPS"
              onPress={retry}
              variant="secondary"
              style={styles.retryBtn}
            />
          </View>
        ) : null}

        {/* ── Modal selector de estaciones ── */}
        <Modal
          visible={showPicker}
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() => setShowPicker(false)}
          accessible
          accessibilityViewIsModal
        >
          <SafeAreaView style={[styles.modalRoot, { backgroundColor: bgColor }]}>
            <View style={styles.modalHeader}>
              <Text
                style={[styles.modalTitle, { color: textColor }]}
                accessibilityRole="header"
                accessibilityLabel={`Selecciona tu estación de inicio. Hay ${ESTACIONES.length} estaciones disponibles.`}
              >
                Selecciona tu estación
              </Text>
              <TouchableOpacity
                onPress={() => {
                  AudioFeedbackService.anunciar('Cerrado');
                  setShowPicker(false);
                }}
                accessible
                accessibilityLabel="Cerrar selector de estaciones"
                accessibilityRole="button"
                style={{ minWidth: 56, minHeight: 56, alignItems: 'center', justifyContent: 'center' }}
              >
                <Text style={[styles.modalClose, { color: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary }]} accessible={false} importantForAccessibility="no">✕</Text>
              </TouchableOpacity>
            </View>
            <StationPicker
              onSelect={handlePickStation}
              selectedId={activeStation?.id}
            />
          </SafeAreaView>
        </Modal>

        {/* ── Rutas preferidas ── */}
        {favoriteItems.length > 0 && (
          <View
            style={styles.favSection}
            accessible={false}
          >
            <Text
              style={[styles.favTitle, { color: textColor }]}
              accessibilityRole="header"
              accessible
              accessibilityLabel={`Rutas preferidas. ${favoriteItems.length} guardadas.`}
            >
              ★ Rutas preferidas
            </Text>
            {favoriteItems.map((fav) => (
              <TouchableOpacity
                key={fav.id}
                style={[styles.favCard, isDark && styles.favCardDark]}
                onPress={() => handleNavigateFavorite(fav)}
                accessible
                accessibilityLabel={`${fav.route.spokenName ?? `Línea ${fav.route.line}: ${fav.route.name}`} desde ${fav.station.name}${fav.route.destino ? ` hasta ${fav.route.destino.name}` : ''}`}
                accessibilityHint="Toca para iniciar navegación directamente"
                accessibilityRole="button"
                activeOpacity={0.75}
              >
                <View
                  style={[styles.favBadge, { backgroundColor: fav.route.color ?? COLORS.primary }]}
                  accessible={false}
                  importantForAccessibility="no-hide-descendants"
                >
                  <Text style={styles.favBadgeText} numberOfLines={1} adjustsFontSizeToFit>{fav.route.spokenName ? fav.route.line : `L${fav.route.line}`}</Text>
                </View>
                <View style={styles.favInfo} accessible={false} importantForAccessibility="no-hide-descendants">
                  <Text style={[styles.favRouteName, { color: textColor }]} numberOfLines={1}>
                    {fav.route.name}
                  </Text>
                  <Text style={[styles.favStation, { color: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary }]} numberOfLines={1}>
                    desde {fav.station.name}
                  </Text>
                </View>
                <Text style={styles.favArrow} accessible={false} importantForAccessibility="no">▶</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* ── Botones de acción ── */}
        <View style={styles.actions}>
          <AccessibleButton
            label="Elegir destino"
            hint="Escribe o escucha las estaciones para elegir a dónde vas"
            onPress={handleSelectRoute}
            variant="primary"
            disabled={!canProceed}
          />
          <AccessibleButton
            label="Cambiar estación"
            hint="Ingresa manualmente una estación diferente"
            onPress={handleChangeStation}
            variant="secondary"
          />
          <AccessibleButton
            label="Ver historial de viajes"
            hint="Muestra tus últimos 20 viajes realizados"
            onPress={() => navigation.navigate('History')}
            variant="secondary"
          />
          {FEATURES.registroCampo && (
            <AccessibleButton
              label="Prueba guía interior"
              hint="Solo para el equipo: ver en vivo el algoritmo AURA dentro de la estación"
              onPress={() => navigation.navigate('PruebaInterior')}
              variant="secondary"
            />
          )}
          {FEATURES.registroCampo && (
            <AccessibleButton
              label="Registros de prueba"
              hint="Solo para el equipo: ver y guardar los registros de las pruebas de campo"
              onPress={() => navigation.navigate('Registros')}
              variant="secondary"
            />
          )}
          {__DEV__ && FEATURES.dispositivoPi && (
            <AccessibleButton
              label="Test BLE (dev)"
              hint="Abre la pantalla de prueba de conexión Bluetooth con el Raspberry Pi"
              onPress={() => navigation.navigate('BLETest')}
              variant="secondary"
            />
          )}
        </View>

        {/* ── Indicador offline ── */}
        {isOffline ? <OfflineIndicator /> : null}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xl,
    paddingBottom: SPACING.lg,
    gap: SPACING.lg,
  },
  header: {
    alignItems: 'center',
    gap: SPACING.xs,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  logo: {
    width: 48,
    height: 48,
  },
  title: {
    ...TYPOGRAPHY.title,
  },
  subtitle: {
    ...TYPOGRAPHY.subtitle,
  },
  stationCard: {
    borderRadius: BORDER_RADIUS.lg,
    padding: SPACING.lg,
    borderLeftWidth: 4,
    borderLeftColor: COLORS.primary,
    gap: SPACING.xs,
  },
  stationName: {
    ...TYPOGRAPHY.stationName,
    color: COLORS.primary,
  },
  stationDistance: {
    ...TYPOGRAPHY.body,
    color: COLORS.textSecondary,
  },
  linesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.xs,
    marginTop: SPACING.xs,
  },
  lineChip: {
    minWidth: 44,
    height: 36,
    borderRadius: BORDER_RADIUS.sm,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lineChipText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 18,
  },
  stationCta: {
    ...TYPOGRAPHY.body,
    fontWeight: '700',
    marginTop: SPACING.xs,
  },
  errorCard: {
    backgroundColor: COLORS.errorBg,
    borderRadius: BORDER_RADIUS.lg,
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  errorText: {
    ...TYPOGRAPHY.body,
    color: COLORS.error,
  },
  retryBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: SPACING.md,
  },
  modalRoot: {
    flex: 1,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.md,
  },
  modalTitle: {
    ...TYPOGRAPHY.subtitle,
    fontWeight: '700',
  },
  modalClose: {
    ...TYPOGRAPHY.subtitle,
    fontWeight: '600',
  },
  actions: {
    gap: SPACING.md,
  },
  // Rutas preferidas
  favSection: {
    gap: SPACING.sm,
  },
  favTitle: {
    fontSize: 20,
    fontWeight: '700',
    marginBottom: SPACING.xs,
  },
  favCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: BORDER_RADIUS.lg,
    padding: SPACING.md,
    gap: SPACING.md,
    ...SHADOW.sm,
    borderLeftWidth: 3,
    borderLeftColor: '#F5A623',
  },
  favCardDark: {
    backgroundColor: '#2A2A3E',
  },
  favBadge: {
    width: 52,
    height: 52,
    borderRadius: BORDER_RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  favBadgeText: {
    color: '#FFF',
    fontWeight: 'bold',
    fontSize: 19,
  },
  favInfo: {
    flex: 1,
    gap: 4,
  },
  favRouteName: {
    fontSize: 20,
    fontWeight: 'bold',
  },
  favStation: {
    fontSize: 18,
    color: COLORS.textSecondary,
  },
  favArrow: {
    fontSize: 22,
    color: COLORS.primary,
    paddingHorizontal: SPACING.xs,
  },
});

export default HomeScreen;
