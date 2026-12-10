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
import { useFavoritos } from '../hooks/useFavoritos';
import { useToqueDoble, fraseToque } from '../utils/toqueDoble';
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
  const [tocadoId, setTocadoId] = useState(null);
  const toque = useToqueDoble();

  const { nearestStation, loading, error, retry } = useGPS();
  useNetworkState();
  const isOffline = useSelector((s) => s.ui.isOffline);
  const { items: favoriteItems } = useFavoritos();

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
      `${fraseLineas(nearestStation.id)} Toca dos veces la estación para elegir tu destino.` +
      (favoriteItems.length
        ? ` Tienes ${favoriteItems.length} ${favoriteItems.length === 1 ? 'ruta favorita' : 'rutas favoritas'} más abajo.`
        : '');
    // Antes: voz de la app + anuncio de TalkBack → con TalkBack se oía dos veces.
    AudioFeedbackService.anunciar(msg);
  }, [loading, nearestStation]);

  // Si con un GPS más preciso (o al caminar) cambia la estación más cercana,
  // se avisa, salvo que el usuario ya haya elegido una a mano.
  const ultimaAnunciadaRef = useRef(null);
  useEffect(() => {
    if (!nearestStation) return;
    const anterior = ultimaAnunciadaRef.current;
    ultimaAnunciadaRef.current = nearestStation.id;
    if (!anterior || anterior === nearestStation.id || pickedStation) return;
    const distancia = nearestStation.distance ? `, a ${formatDistance(nearestStation.distance)}` : '';
    AudioFeedbackService.anunciar(
      `Ahora tu estación más cercana es ${nearestStation.name}${distancia}.`
    );
  }, [nearestStation, pickedStation]);

  const activeStation = pickedStation ?? nearestStation;
  const lineasActivas = activeStation ? lineasEnEstacion(activeStation.id) : [];

  const handleSelectRoute = async () => {
    if (!activeStation) return;
    await HapticsService.light();
    navigation.navigate('SelectRoute', { station: activeStation });
  };

  const handleChangeStation = () => {
    setShowPicker(true);
    AudioFeedbackService.anunciar('Selecciona tu estación. Toca una vez para escuchar su nombre y dos veces para elegirla.');
  };

  const handlePickStation = (station) => {
    setShowPicker(false);
    setPickedStation(station);
    const msg = `Estación seleccionada: ${station.name}. ${fraseLineas(station.id)} Toca dos veces la estación para elegir tu destino.`;
    AudioFeedbackService.anunciar(msg);
  };

  const fraseFavorito = (fav) =>
    `${fav.route.spokenName ?? `Línea ${fav.route.line}`} desde ${fav.station.name}${fav.route.destino ? ` hasta ${fav.route.destino.name}` : ''}`;

  const handleAddFavorite = async () => {
    await HapticsService.light();
    navigation.navigate('ElegirFavoritas', { station: activeStation ?? null });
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
            onPress={() =>
              toque(`est:${activeStation.id}`, {
                leer: ({ primera }) => {
                  setTocadoId(null);
                  HapticsService.light();
                  AudioFeedbackService.leerAhora(
                    fraseToque(`Estación ${activeStation.name}`, primera, 'elegir tu destino')
                  );
                },
                elegir: handleSelectRoute,
              })
            }
            activeOpacity={0.8}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={`Estación ${activeStation.name}${
              activeStation.distance ? `, a ${formatDistance(activeStation.distance)} de tu ubicación` : ', seleccionada manualmente'
            }. ${fraseLineas(activeStation.id)}`}
            accessibilityHint="Elige tu destino y qué líneas tomar"
          >
            <Text style={[styles.stationName, isDark && { color: COLORS.primaryOnDark }]} accessible={false} importantForAccessibility="no">{activeStation.name}</Text>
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
              Toca dos veces para elegir tu destino ▶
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

        {/* ── Mis rutas favoritas: fila deslizable, como en Netflix ── */}
        <View style={styles.favSection} accessible={false}>
          <Text
            style={[styles.favTitle, { color: textColor }]}
            accessibilityRole="header"
            accessible
            accessibilityLabel={
              favoriteItems.length
                ? `Mis rutas favoritas. ${favoriteItems.length} guardadas. Desliza para verlas. Toca una vez para escucharla y dos veces para empezar el viaje.`
                : 'Mis rutas favoritas. Aún no tienes ninguna. Toca Elegir favoritas para agregarlas.'
            }
          >
            ★ Mis rutas favoritas
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.favFila}>
            {favoriteItems.map((fav) => (
              <TouchableOpacity
                key={fav.id}
                style={[
                  styles.favTile,
                  { backgroundColor: fav.route.color ?? COLORS.primary },
                  tocadoId === fav.id && styles.favTileTocado,
                ]}
                onPress={() =>
                  toque(`fav:${fav.id}`, {
                    leer: ({ primera }) => {
                      setTocadoId(fav.id);
                      HapticsService.light();
                      AudioFeedbackService.leerAhora(fraseToque(`Ruta favorita: ${fraseFavorito(fav)}`, primera, 'empezar'));
                    },
                    elegir: () => handleNavigateFavorite(fav),
                  })
                }
                accessible
                accessibilityLabel={`Ruta favorita: ${fraseFavorito(fav)}`}
                accessibilityHint="Empieza el viaje directamente"
                accessibilityRole="button"
                activeOpacity={0.8}
              >
                <View style={styles.favTileDentro} importantForAccessibility="no-hide-descendants">
                  <Text style={styles.favTileEstrella}>★</Text>
                  <Text style={styles.favTileDestino} numberOfLines={2}>{fav.route.destino?.name ?? fav.route.name}</Text>
                  <Text style={styles.favTileTexto} numberOfLines={1}>desde {fav.station.name}</Text>
                  <Text style={styles.favTileTexto} numberOfLines={1}>{fav.route.name}</Text>
                </View>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              style={[styles.favTile, styles.favTileAgregar, isDark && { backgroundColor: '#2A2A3E' }]}
              onPress={handleAddFavorite}
              accessible
              accessibilityRole="button"
              accessibilityLabel={favoriteItems.length ? 'Elegir o quitar rutas favoritas' : 'Elegir rutas favoritas'}
              accessibilityHint="Abre la lista de destinos para marcar tus rutas favoritas"
            >
              <View style={styles.favTileDentro} importantForAccessibility="no-hide-descendants">
                <Text style={styles.favTileMas}>＋</Text>
                <Text style={[styles.favTileAgregarTexto, isDark && { color: COLORS.primaryOnDark }]}>
                  {favoriteItems.length ? 'Elegir o quitar' : 'Elegir favoritas'}
                </Text>
              </View>
            </TouchableOpacity>
          </ScrollView>
        </View>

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
          {FEATURES.historial && (
            <AccessibleButton
              label="Ver historial de viajes"
              hint="Muestra tus últimos 20 viajes realizados"
              onPress={() => navigation.navigate('History')}
              variant="secondary"
            />
          )}
          <AccessibleButton
            label="Privacidad y términos"
            hint="Lee la política de privacidad y los términos de servicio de ORIENTA"
            onPress={() => navigation.navigate('Legal', { soloLectura: true })}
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
          {FEATURES.pruebaBLE && (
            <AccessibleButton
              label="Prueba Bluetooth (Raspberry)"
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
  favFila: {
    gap: SPACING.sm,
    paddingRight: SPACING.lg,
  },
  favTile: {
    width: 170,
    minHeight: 150,
    borderRadius: BORDER_RADIUS.lg,
    padding: SPACING.md,
    ...SHADOW.sm,
  },
  favTileTocado: {
    borderWidth: 4,
    borderColor: '#FFD54A',
  },
  favTileDentro: {
    flex: 1,
    gap: 2,
  },
  favTileEstrella: {
    fontSize: 26,
    color: '#FFD54A',
    alignSelf: 'flex-end',
    lineHeight: 30,
  },
  favTileDestino: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: 'bold',
    lineHeight: 28,
  },
  favTileTexto: {
    color: '#FFFFFF',
    fontSize: 18,
  },
  favTileAgregar: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  favTileMas: {
    fontSize: 48,
    color: COLORS.primary,
    textAlign: 'center',
    lineHeight: 56,
  },
  favTileAgregarTexto: {
    fontSize: 20,
    fontWeight: 'bold',
    color: COLORS.primary,
    textAlign: 'center',
  },
  favEmpty: {
    fontSize: 18,
    lineHeight: 26,
  },
  favRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: SPACING.sm,
  },
  favQuitar: {
    width: 60,
    minHeight: 60,
    borderRadius: BORDER_RADIUS.lg,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: COLORS.error,
  },
  favQuitarText: {
    fontSize: 24,
    fontWeight: 'bold',
    color: COLORS.error,
  },
  favCard: {
    flex: 1,
    minHeight: 60,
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
