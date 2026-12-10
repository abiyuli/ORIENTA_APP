import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  useColorScheme,
} from 'react-native';
import { COLORS, TYPOGRAPHY, SPACING, BORDER_RADIUS } from '../../utils/constants';
import stationsData from '../../data/metropolitano_lima.json';
import { useToqueDoble, fraseToque } from '../../utils/toqueDoble';
import { AudioFeedbackService } from '../../services/audio/AudioFeedbackService';
import { HapticsService } from '../../services/haptics/HapticsService';

const ALL_STATIONS = stationsData.paraderos;

const StationPicker = ({ onSelect, selectedId }) => {
  const [query, setQuery] = useState('');
  const [tocadaId, setTocadaId] = useState(null);
  const toque = useToqueDoble();
  const isDark = useColorScheme() === 'dark';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_STATIONS;
    return ALL_STATIONS.filter((s) => s.nombre.toLowerCase().includes(q));
  }, [query]);

  const textColor   = isDark ? COLORS.textDark      : COLORS.text;
  const subColor    = isDark ? COLORS.textSecondaryDark : COLORS.textSecondary;
  const bgColor     = isDark ? COLORS.backgroundDark : COLORS.background;
  const borderColor = isDark ? COLORS.borderDark     : COLORS.border;

  return (
    <View style={styles.container}>
      <TextInput
        style={[
          styles.searchInput,
          {
            backgroundColor: isDark ? COLORS.cardBgDark : COLORS.background,
            color: textColor,
            borderColor,
          },
        ]}
        placeholder="Buscar estación..."
        placeholderTextColor={subColor}
        value={query}
        onChangeText={setQuery}
        accessible
        accessibilityLabel="Buscar estación"
        accessibilityHint="Escribe para filtrar la lista de estaciones"
        returnKeyType="search"
        clearButtonMode="while-editing"
      />

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        accessibilityLabel={`Lista de estaciones. ${filtered.length} resultado${filtered.length !== 1 ? 's' : ''}.`}
        accessibilityRole="list"
        renderItem={({ item, index }) => {
          const isSelected = item.id === selectedId;
          const tocada = item.id === tocadaId && !isSelected;
          return (
            <TouchableOpacity
              style={[
                styles.item,
                { borderBottomColor: borderColor },
                tocada && { backgroundColor: isDark ? COLORS.surfaceDark : COLORS.primaryLight },
                isSelected && [styles.itemSelected, { backgroundColor: isDark ? COLORS.surfaceDark : COLORS.primaryLight }],
              ]}
              // 1 toque: dice el nombre. 2 toques: la elige (con TalkBack, como siempre).
              onPress={() =>
                toque(item.id, {
                  leer: ({ primera }) => {
                    setTocadaId(item.id);
                    HapticsService.light?.();
                    AudioFeedbackService.leerAhora(fraseToque(item.nombre, primera));
                  },
                  elegir: () => onSelect({ id: item.id, name: item.nombre }),
                })
              }
              accessible
              // Sin "hint" en cada fila: con 44 estaciones TalkBack repetía
              // "Toca para seleccionar…" en todas. La posición ayuda a ubicarse.
              accessibilityLabel={`${item.nombre}. ${index + 1} de ${filtered.length}`}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
            >
              <View style={styles.itemRow} accessible={false} importantForAccessibility="no-hide-descendants">
                <View style={[styles.badge, isSelected && styles.badgeSelected, !isSelected && { backgroundColor: borderColor }]}>
                  <Text style={[styles.badgeText, { color: isSelected ? '#fff' : isDark ? COLORS.textDark : COLORS.text }]}>
                    {index + 1}
                  </Text>
                </View>
                <Text style={[styles.itemName, { color: isSelected ? (isDark ? COLORS.primaryOnDark : COLORS.primary) : textColor }]}>
                  {item.nombre}
                </Text>
              </View>
              {isSelected && (
                <Text style={styles.checkmark} accessible={false} importantForAccessibility="no">✓</Text>
              )}
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          <View
            style={styles.empty}
            accessible
            accessibilityLabel="No se encontraron estaciones con ese nombre. Intenta con otro término."
            accessibilityRole="text"
          >
            <Text style={[styles.emptyText, { color: subColor }]} accessible={false} importantForAccessibility="no">
              No se encontraron estaciones
            </Text>
          </View>
        }
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  searchInput: {
    borderWidth: 1.5,
    borderRadius: BORDER_RADIUS.md,
    padding: SPACING.md,
    marginBottom: SPACING.sm,
    ...TYPOGRAPHY.body,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.sm,
    borderBottomWidth: 1,
  },
  itemSelected: {
    borderRadius: BORDER_RADIUS.sm,
    borderBottomColor: 'transparent',
    marginBottom: 1,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    flex: 1,
  },
  badge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeSelected: {
    backgroundColor: COLORS.primary,
  },
  badgeText: {
    fontSize: 18,
    lineHeight: 22,
    fontWeight: '700',
  },
  itemName: {
    ...TYPOGRAPHY.body,
    flex: 1,
  },
  checkmark: {
    color: COLORS.primary,
    fontWeight: '700',
    fontSize: 20,
  },
  empty: {
    paddingVertical: SPACING.xl,
    alignItems: 'center',
  },
  emptyText: {
    ...TYPOGRAPHY.body,
  },
});

export default StationPicker;
