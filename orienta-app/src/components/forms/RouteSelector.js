import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { COLORS, TYPOGRAPHY, SPACING, BORDER_RADIUS, SHADOW } from '../../utils/constants';

const RouteCard = ({ route, onSelect, onToggleFavorite, isFavorite = false, isDark = false }) => {
  const textColor = isDark ? COLORS.textDark : COLORS.text;
  const subColor  = isDark ? COLORS.textSecondaryDark : COLORS.textSecondary;

  return (
    <View style={[styles.card, isDark && styles.cardDark]}>

      {/* ── Área principal pulsable ────────────────────────────────────── */}
      <Pressable
        style={({ pressed }) => [styles.mainArea, pressed && styles.pressed]}
        onPress={() => onSelect(route)}
        accessible={true}
        accessibilityLabel={`${route.spokenName ? `${route.spokenName}. ${route.direction}` : `Línea ${route.line}: ${route.name}`}${isFavorite ? '. Guardada en favoritos' : ''}`}
        accessibilityHint={route.stops.join(', ')}
        accessibilityRole="button"
      >
        <View
          style={[styles.lineIndicator, { backgroundColor: route.color }]}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
        >
          <Text style={styles.lineNumber} numberOfLines={1} adjustsFontSizeToFit>
            {route.spokenName ? route.line : `L${route.line}`}
          </Text>
        </View>

        <View style={styles.info} accessible={false} importantForAccessibility="no-hide-descendants">
          <Text style={[styles.routeName, { color: textColor }]}>{route.name}</Text>
          <Text style={[styles.direction, { color: subColor }]}>{route.direction}</Text>
          <Text style={[styles.stops, { color: subColor }]} numberOfLines={1}>
            {route.stops.join(' → ')}
          </Text>
        </View>
      </Pressable>

      {/* ── Botón favorito — hermano del área principal, no hijo ───────── */}
      {onToggleFavorite && (
        <Pressable
          style={({ pressed }) => [styles.starBtn, pressed && styles.pressed]}
          onPress={() => onToggleFavorite(route)}
          accessible={true}
          accessibilityLabel={isFavorite ? 'Quitar de favoritos' : 'Guardar en favoritos'}
          accessibilityHint={
            isFavorite
              ? 'Elimina esta ruta de tus favoritos'
              : 'Guarda esta ruta para acceso rápido desde la pantalla principal'
          }
          accessibilityRole="button"
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Text style={[styles.star, isFavorite && styles.starActive]}>
            {isFavorite ? '★' : '☆'}
          </Text>
        </Pressable>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: BORDER_RADIUS.lg,
    marginBottom: SPACING.md,
    overflow: 'hidden',
    ...SHADOW.sm,
  },
  cardDark: {
    backgroundColor: '#2A2A3E',
  },
  pressed: {
    opacity: 0.75,
  },
  mainArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.md,
    gap: SPACING.md,
  },
  lineIndicator: {
    width: 56,
    height: 56,
    borderRadius: BORDER_RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  lineNumber: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 20,
  },
  info: {
    flex: 1,
    gap: SPACING.xs,
  },
  routeName: {
    fontSize: 22,
    fontWeight: 'bold',
  },
  direction: {
    fontSize: 18,
  },
  stops: {
    fontSize: 18,
  },
  starBtn: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    justifyContent: 'center',
    alignItems: 'center',
  },
  star: {
    fontSize: 32,
    color: COLORS.textSecondary,
  },
  starActive: {
    color: '#7A4F00', // 7,1:1 sobre blanco (antes #F5A623, 2:1)
  },
});

export default RouteCard;
