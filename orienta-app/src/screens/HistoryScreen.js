import React, { useEffect, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  Alert,
  useColorScheme,
  AccessibilityInfo,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HapticsService } from '../services/haptics/HapticsService';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import { useDispatch, useSelector } from 'react-redux';
import { clearHistory, loadHistory } from '../redux/slices/historySlice';
import { StorageService } from '../services/storage/StorageService';
import TripListItem from '../components/history/TripListItem';
import LoadingSpinner from '../components/common/LoadingSpinner';
import { COLORS, SPACING, TYPOGRAPHY, BORDER_RADIUS } from '../utils/constants';

const HISTORY_KEY = '@orienta:history';

const doublePulse = () => HapticsService.doublePulse();

// Mock trips para desarrollo
const MOCK_TRIPS = [
  {
    id: 'trip-001',
    line: 'A',
    lineName: 'Ruta A: Estación Central - Naranjal',
    originStation: 'Estación Central',
    destinationStation: 'Naranjal',
    startTime: Date.now() - 3600_000,
    durationMin: 38,
    stopsCompleted: [
      'Estación Central', 'Colmena', 'Jirón de la Unión', 'Tacna',
      'Ramón Castilla', 'Caquetá', 'Parque del Trabajo', 'Estación UNI',
      'Honorio Delgado', 'El Milagro', 'Tomás Valle', 'Los Jazmines',
      'Independencia', 'Pacífico', 'Izaguirre', 'Naranjal',
    ],
  },
  {
    id: 'trip-002',
    line: 'A',
    lineName: 'Ruta A: Estación Central - Naranjal',
    originStation: 'Caquetá',
    destinationStation: 'Naranjal',
    startTime: Date.now() - 86_400_000,
    durationMin: 22,
    stopsCompleted: [
      'Caquetá', 'Parque del Trabajo', 'Estación UNI',
      'Honorio Delgado', 'Tomás Valle', 'Independencia', 'Naranjal',
    ],
  },
  {
    id: 'trip-003',
    line: 'A',
    lineName: 'Ruta A: Estación Central - Naranjal',
    originStation: 'Estación Central',
    destinationStation: 'Estación UNI',
    startTime: Date.now() - 172_800_000,
    durationMin: 18,
    stopsCompleted: [
      'Estación Central', 'Colmena', 'Jirón de la Unión',
      'Tacna', 'Ramón Castilla', 'Caquetá', 'Parque del Trabajo', 'Estación UNI',
    ],
  },
];

const EmptyState = ({ isDark }) => (
  <View
    style={styles.emptyRoot}
    accessible
    accessibilityLabel="Sin viajes registrados. Tus últimos 20 viajes aparecerán aquí."
    accessibilityRole="text"
  >
    <Text style={styles.emptyIcon} accessible={false} importantForAccessibility="no">🚌</Text>
    <Text
      style={[styles.emptyTitle, { color: isDark ? COLORS.textDark : COLORS.text }]}
      accessible={false}
      importantForAccessibility="no"
    >
      Sin viajes registrados
    </Text>
    <Text style={[styles.emptySub, { color: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary }]} accessible={false} importantForAccessibility="no">
      Tus últimos 20 viajes aparecerán aquí
    </Text>
  </View>
);

const HistoryScreen = ({ navigation }) => {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const dispatch = useDispatch();
  const { trips, loading } = useSelector((s) => s.history);

  const bgColor = isDark ? COLORS.backgroundDark : COLORS.background;
  const textColor = isDark ? COLORS.textDark : COLORS.text;
  const headerBg = isDark ? '#16162A' : '#FFFFFF';

  // Cargar historial de AsyncStorage al montar
  useEffect(() => {
    const hydrate = async () => {
      const saved = await StorageService.get(HISTORY_KEY);
      if (saved && Array.isArray(saved)) {
        dispatch(loadHistory(saved));
        const msg = `Historial cargado. ${saved.length} viaje${saved.length !== 1 ? 's' : ''} registrado${saved.length !== 1 ? 's' : ''}.`;
        AudioFeedbackService.anunciar(msg);
      } else if (__DEV__) {
        dispatch(loadHistory(MOCK_TRIPS));
        const msg = `Historial de viajes. ${MOCK_TRIPS.length} viajes registrados.`;
        AudioFeedbackService.anunciar(msg);
      } else {
        AudioFeedbackService.anunciar('Sin viajes registrados.');
      }
    };
    hydrate();
  }, [dispatch]);

  const handleGoBack = useCallback(async () => {
    await HapticsService.light();
    AudioFeedbackService.anunciar('Volviendo');
    navigation.goBack();
  }, [navigation]);

  const handleClear = useCallback(() => {
    Alert.alert(
      'Borrar historial',
      '¿Eliminar todos los viajes registrados? Esta acción no se puede deshacer.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Borrar',
          style: 'destructive',
          onPress: async () => {
            await doublePulse();
            dispatch(clearHistory());
            await StorageService.remove(HISTORY_KEY);
          },
        },
      ],
      { cancelable: true }
    );
  }, [dispatch]);

  const renderItem = useCallback(
    ({ item }) => <TripListItem trip={item} isDark={isDark} />,
    [isDark]
  );

  const keyExtractor = useCallback((item) => item.id, []);

  const ListHeader = (
    <View
      style={[styles.listHeader, { backgroundColor: headerBg }]}
      accessible
      accessibilityLabel={`Últimos ${trips.length} viaje${trips.length !== 1 ? 's' : ''} registrados.`}
      accessibilityRole="header"
    >
      <Text
        style={[styles.sectionLabel, { color: isDark ? '#8888AA' : COLORS.textSecondary }]}
        accessible={false}
        importantForAccessibility="no"
      >
        ÚLTIMOS {trips.length} VIAJE{trips.length !== 1 ? 'S' : ''}
      </Text>
    </View>
  );

  const ListFooter = trips.length > 0 ? (
    <View
      style={styles.footer}
      accessible
      accessibilityLabel="Solo se guardan los últimos 20 viajes."
      accessibilityRole="text"
    >
      <Text style={[styles.footerNote, { color: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary }]} accessible={false} importantForAccessibility="no">
        Solo se guardan los últimos 20 viajes
      </Text>
    </View>
  ) : null;

  return (
    <SafeAreaView
      style={[styles.root, { backgroundColor: bgColor }]}
      edges={['top', 'bottom']}
    >
      {/* ── CABECERA ─────────────────────────────────────────────────────────── */}
      <View style={[styles.header, { backgroundColor: headerBg, borderBottomColor: isDark ? '#2A2A3E' : COLORS.border }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={handleGoBack}
          accessible
          accessibilityLabel="Volver"
          accessibilityHint="Regresa a la pantalla anterior"
          accessibilityRole="button"
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Text style={[styles.backIcon, { color: COLORS.primary }]} accessible={false} importantForAccessibility="no">←</Text>
        </TouchableOpacity>

        <Text
          style={[styles.title, { color: textColor }]}
          accessibilityRole="header"
          accessibilityLabel="Historial de viajes"
        >
          Historial
        </Text>

        {trips.length > 0 ? (
          <TouchableOpacity
            style={styles.clearBtn}
            onPress={handleClear}
            accessible
            accessibilityLabel="Borrar historial"
            accessibilityHint="Elimina todos los viajes guardados"
            accessibilityRole="button"
          >
            <Text style={styles.clearText}>Borrar</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.clearBtn} />
        )}
      </View>

      {/* ── CONTENIDO ────────────────────────────────────────────────────────── */}
      {loading ? (
        <LoadingSpinner message="Cargando historial…" />
      ) : trips.length === 0 ? (
        <EmptyState isDark={isDark} />
      ) : (
        <FlatList
          data={trips}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          ListHeaderComponent={ListHeader}
          ListFooterComponent={ListFooter}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          accessibilityLabel="Lista de viajes realizados"
        />
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderBottomWidth: 1,
    minHeight: 48,
  },
  backBtn: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backIcon: {
    fontSize: 26,
    fontWeight: 'bold',
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    lineHeight: 28,
    flex: 1,
    textAlign: 'center',
  },
  clearBtn: {
    width: 68,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  clearText: {
    fontSize: 18,
    color: COLORS.error,
    fontWeight: '600',
  },

  // Lista
  list: {
    paddingBottom: SPACING.lg,
    paddingTop: SPACING.sm,
  },
  listHeader: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xs,
  },
  sectionLabel: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    lineHeight: 20,
  },

  // Footer
  footer: {
    alignItems: 'center',
    paddingVertical: SPACING.md,
  },
  footerNote: {
    fontSize: 18,
    lineHeight: 22,
  },

  // Empty state
  emptyRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: SPACING.sm,
  },
  emptyTitle: {
    fontSize: 22,
    fontWeight: '700',
    lineHeight: 30,
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 20,
    lineHeight: 28,
    textAlign: 'center',
  },
});

export default HistoryScreen;
