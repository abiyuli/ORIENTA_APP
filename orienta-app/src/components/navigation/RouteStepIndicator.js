import React, { useRef, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, useColorScheme } from 'react-native';
import { COLORS, SPACING, TYPOGRAPHY } from '../../utils/constants';

const STEP_WIDTH = 120;

/** "Recorrido de 12 paradas. Pasaste 3. Próxima: Caquetá. Después: Dos de Mayo, Quilca. Destino: Central." */
export const resumenParadas = (stops, actual) => {
  if (!stops.length) return 'Sin paradas';
  const total = Math.max(stops.length - 1, 0);
  const destino = stops[stops.length - 1]?.name;
  const proxima = stops[actual]?.name;
  const despues = stops.slice(actual + 1, -1).slice(0, 2).map((s) => s.name);
  return [
    `Recorrido de ${total} ${total === 1 ? 'parada' : 'paradas'}.`,
    actual > 1 ? `Pasaste ${actual - 1}.` : '',
    proxima && actual < stops.length - 1 ? `Próxima: ${proxima}.` : '',
    despues.length ? `Después: ${despues.join(', ')}.` : '',
    `Destino: ${destino}.`,
  ].filter(Boolean).join(' ');
};

const RouteStepIndicator = ({ stops = [], currentIndex = 0, routeColor = COLORS.primary }) => {
  const isDark = useColorScheme() === 'dark';
  const scrollRef = useRef(null);

  useEffect(() => {
    const offset = Math.max(0, (currentIndex - 1) * STEP_WIDTH);
    scrollRef.current?.scrollTo({ x: offset, animated: true });
  }, [currentIndex]);

  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.scroll}
      contentContainerStyle={styles.content}
      // Un solo elemento para TalkBack con un resumen (antes cada parada era
      // un elemento aparte y había que deslizar por 20–30 nombres).
      accessible={true}
      accessibilityLabel={resumenParadas(stops, currentIndex)}
    >
      {stops.map((stop, i) => {
        const isPast = i < currentIndex;
        const isCurrent = i === currentIndex;
        const isDestination = i === stops.length - 1;

        return (
          <View key={stop.name} style={styles.step} importantForAccessibility="no-hide-descendants">
            {/* Línea de conexión izquierda */}
            {i > 0 && (
              <View
                style={[
                  styles.connector,
                  { backgroundColor: isPast || isCurrent ? routeColor : COLORS.border },
                ]}
              />
            )}

            {/* Punto */}
            <View
              style={[
                styles.dot,
                { backgroundColor: isDark ? COLORS.cardBgDark : '#FFFFFF', borderColor: isDark ? COLORS.borderDark : COLORS.border },
                isPast && { backgroundColor: routeColor, borderColor: routeColor },
                isCurrent && {
                  backgroundColor: routeColor,
                  borderColor: routeColor,
                  transform: [{ scale: 1.3 }],
                },
                isDestination && !isCurrent && !isPast && {
                  borderColor: '#CC0000',
                  borderWidth: 3,
                },
              ]}
            />

            {/* Línea de conexión derecha */}
            {i < stops.length - 1 && (
              <View
                style={[
                  styles.connector,
                  { backgroundColor: isPast ? routeColor : COLORS.border },
                ]}
              />
            )}

            {/* Label */}
            <Text
              style={[
                styles.label,
                { color: isDark ? COLORS.textSecondaryDark : COLORS.text },
                // En oscuro el color de la línea (azul/rojo oscuro) no se lee: 2:1.
                isCurrent && { color: isDark ? COLORS.primaryOnDark : routeColor, fontWeight: 'bold' },
                isPast && { color: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary },
                isDestination && !isCurrent && { color: isDark ? '#FF9A9A' : COLORS.error },
              ]}
              numberOfLines={2}
            >
              {stop.name}
            </Text>
          </View>
        );
      })}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: { flexGrow: 0 },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
    alignItems: 'flex-start',
  },
  step: {
    width: STEP_WIDTH,
    alignItems: 'center',
    position: 'relative',
  },
  dot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    zIndex: 1,
  },
  connector: {
    position: 'absolute',
    top: 7,
    width: '50%',
    height: 2,
  },
  label: {
    marginTop: SPACING.sm,
    fontSize: 18,
    textAlign: 'center',
    width: STEP_WIDTH - 8,
  },
});

export default RouteStepIndicator;
