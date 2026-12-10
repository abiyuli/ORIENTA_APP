import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  LayoutAnimation,
} from 'react-native';
import { HapticsService } from '../../services/haptics/HapticsService';
import { COLORS, SPACING, BORDER_RADIUS, TYPOGRAPHY, LINE_COLORS, SHADOW } from '../../utils/constants';
import { formatTripDate, formatDuration } from '../../utils/formatters';

const ROUTE_COLORS = {
  'R-9605':  '#0055BB',
  'R-IO66':  '#CC0000',
  'R-1702':  '#007733',
  'R-1802':  '#DD5500',
  'R-1132B': '#8800BB',
  'R-1435XS':'#005577',
  ...LINE_COLORS,
};

const TripListItem = ({ trip, isDark = false }) => {
  const [expanded, setExpanded] = useState(false);

  const lineColor = trip.color ?? ROUTE_COLORS[trip.line] ?? COLORS.primary;
  const textColor = isDark ? COLORS.textDark : COLORS.text;
  const cardBg    = isDark ? '#2A2A3E' : '#FFFFFF';
  const subColor  = isDark ? COLORS.textSecondaryDark : COLORS.textSecondary;

  const handleToggle = async () => {
    await HapticsService.light();
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded(prev => !prev);
  };

  const dateLabel     = formatTripDate(trip.startTime);
  const durationLabel = formatDuration(trip.durationMin);
  const stopCount     = trip.stopsCompleted?.length ?? 0;

  return (
    <View style={[styles.card, { backgroundColor: cardBg }, isDark && styles.cardDark]}>
      {/* barra de color lateral */}
      <View style={[styles.accent, { backgroundColor: lineColor }]} accessibilityElementsHidden importantForAccessibility="no" />

      {/* ── CABECERA ─────────────────────────────────────────────────── */}
      <TouchableOpacity
        style={styles.header}
        onPress={handleToggle}
        accessible
        accessibilityLabel={`${trip.simulado ? 'Viaje simulado. ' : ''}${trip.lineName ?? `Línea ${trip.line}`}, de ${trip.originStation} a ${trip.destinationStation}`}
        accessibilityHint={`${dateLabel}. ${durationLabel}. ${stopCount} paradas. Toca para ${expanded ? 'ocultar' : 'ver'} detalles`}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        activeOpacity={0.75}
      >
        {/* Badge compacto */}
        <View
          style={[styles.badge, { backgroundColor: lineColor }]}
          accessibilityElementsHidden
          importantForAccessibility="no"
        >
          <Text style={styles.badgeText} numberOfLines={1}>{trip.line}</Text>
        </View>

        {/* Ruta y meta */}
        <View style={styles.info}>
          <Text style={[styles.routeText, { color: textColor }]} numberOfLines={1}>
            {trip.originStation} → {trip.destinationStation}
          </Text>
          {trip.simulado ? (
            <Text style={[styles.metaText, { color: isDark ? '#FFC58A' : COLORS.warning, fontWeight: '700' }]}>SIMULADO</Text>
          ) : null}
          <View style={styles.metaRow}>
            <Text style={[styles.metaText, { color: subColor }]}>{dateLabel}</Text>
            <Text style={[styles.dot, { color: subColor }]}>·</Text>
            <Text style={[styles.metaText, { color: subColor }]}>{durationLabel}</Text>
            <Text style={[styles.dot, { color: subColor }]}>·</Text>
            <Text style={[styles.metaText, { color: subColor }]}>{stopCount} paradas</Text>
          </View>
        </View>

        {/* Chevron */}
        <Text
          style={[styles.chevron, { color: subColor }]}
          accessibilityElementsHidden
          importantForAccessibility="no"
        >
          {expanded ? '▲' : '▼'}
        </Text>
      </TouchableOpacity>

      {/* ── DETALLES (expandidos) ────────────────────────────────────── */}
      {expanded && (
        <View style={[styles.details, { borderTopColor: isDark ? '#3A3A50' : COLORS.border }]}>

          {/* Origen → Destino en timeline compacto */}
          <View style={styles.timeline}>
            <View style={styles.timelineRow} accessible accessibilityLabel={`Origen: ${trip.originStation}`} accessibilityRole="text">
              <View style={[styles.dot2, { borderColor: lineColor }]} importantForAccessibility="no" accessibilityElementsHidden />
              <View style={styles.timelineLabel}>
                <Text style={[styles.labelCap, { color: subColor }]}>ORIGEN</Text>
                <Text style={[styles.labelVal, { color: textColor }]}>{trip.originStation}</Text>
              </View>
            </View>
            <View style={[styles.timelineLine, { backgroundColor: lineColor }]} importantForAccessibility="no" accessibilityElementsHidden />
            <View style={styles.timelineRow} accessible accessibilityLabel={`Destino: ${trip.destinationStation}`} accessibilityRole="text">
              <View style={[styles.dot2, { borderColor: lineColor, backgroundColor: lineColor }]} importantForAccessibility="no" accessibilityElementsHidden />
              <View style={styles.timelineLabel}>
                <Text style={[styles.labelCap, { color: subColor }]}>DESTINO</Text>
                <Text style={[styles.labelVal, { color: textColor }]}>{trip.destinationStation}</Text>
              </View>
            </View>
          </View>

          {/* Paradas completadas — lista compacta */}
          {stopCount > 0 && (
            <View
              style={[styles.stopsBox, { borderColor: isDark ? '#3A3A50' : COLORS.border }]}
              accessible
              accessibilityLabel={`Paradas completadas: ${trip.stopsCompleted.join(', ')}`}
              accessibilityRole="text"
            >
              <Text style={[styles.labelCap, { color: subColor }]} importantForAccessibility="no" accessibilityElementsHidden>
                PARADAS ({stopCount})
              </Text>
              <Text style={[styles.stopsList, { color: subColor }]} numberOfLines={3} importantForAccessibility="no" accessibilityElementsHidden>
                {trip.stopsCompleted.join(' · ')}
              </Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    borderRadius: BORDER_RADIUS.lg,
    overflow: 'hidden',
    flexDirection: 'row',
    ...SHADOW.sm,
  },
  cardDark: {
    boxShadow: 'none',
    elevation: 0,
  },
  accent: {
    width: 4,
    flexShrink: 0,
  },
  header: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.sm,
    gap: SPACING.sm,
  },
  badge: {
    width: 44,
    height: 44,
    borderRadius: BORDER_RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  badgeText: {
    color: '#FFF',
    fontWeight: 'bold',
    fontSize: 18,
    textAlign: 'center',
  },
  info: {
    flex: 1,
    gap: 4,
  },
  routeText: {
    fontSize: 19,
    fontWeight: '600',
    lineHeight: 26,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  metaText: {
    fontSize: 18,
    lineHeight: 22,
  },
  dot: {
    fontSize: 18,
  },
  chevron: {
    fontSize: 18,
    paddingHorizontal: SPACING.xs,
  },

  // Detalles expandidos
  details: {
    marginLeft: 4,
    flex: 1,
    borderTopWidth: 1,
    paddingHorizontal: SPACING.sm,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.sm,
    gap: SPACING.sm,
  },

  // Timeline
  timeline: {
    gap: 0,
  },
  timelineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  timelineLine: {
    width: 2,
    height: 16,
    marginLeft: 7,
  },
  dot2: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    backgroundColor: 'transparent',
    flexShrink: 0,
  },
  timelineLabel: {
    flex: 1,
    paddingVertical: 4,
  },
  labelCap: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  labelVal: {
    fontSize: 18,
    fontWeight: '500',
    lineHeight: 26,
  },

  // Paradas
  stopsBox: {
    borderWidth: 1,
    borderRadius: BORDER_RADIUS.sm,
    padding: SPACING.sm,
    gap: 4,
  },
  stopsList: {
    fontSize: 18,
    lineHeight: 22,
  },
});

export default TripListItem;
