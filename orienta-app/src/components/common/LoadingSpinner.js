import React from 'react';
import { View, ActivityIndicator, Text, StyleSheet, useColorScheme } from 'react-native';
import { COLORS, SPACING, TYPOGRAPHY } from '../../utils/constants';

const LoadingSpinner = ({ message = 'Cargando...' }) => {
  const isDark = useColorScheme() === 'dark';
  return (
    <View
      style={styles.container}
      accessible={true}
      accessibilityLabel={`Cargando: ${message}`}
      accessibilityRole="progressbar"
    >
      <ActivityIndicator size="large" color={COLORS.primary} accessible={false} importantForAccessibility="no" />
      <Text
        style={[styles.message, { color: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary }]}
        accessible={false}
        importantForAccessibility="no"
      >
        {message}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
  },
  message: {
    ...TYPOGRAPHY.subtitle,
    marginTop: SPACING.sm,
  },
});

export default LoadingSpinner;
