import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { COLORS, TYPOGRAPHY, SPACING, BORDER_RADIUS } from '../../utils/constants';

const OfflineIndicator = ({ message = 'Sin conexión — usando datos guardados' }) => (
  <View
    style={styles.container}
    accessible={true}
    accessibilityLabel={`Advertencia: ${message}`}
    accessibilityRole="alert"
  >
    <Text style={styles.icon} accessible={false} importantForAccessibility="no">⚠</Text>
    <Text style={styles.text} accessible={false} importantForAccessibility="no">{message}</Text>
  </View>
);

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.offlineBg,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: BORDER_RADIUS.md,
    borderLeftWidth: 4,
    borderLeftColor: COLORS.warning,
    gap: SPACING.sm,
  },
  icon: {
    fontSize: 24,
    color: COLORS.warning,
  },
  text: {
    ...TYPOGRAPHY.body,
    color: COLORS.warning,
    fontWeight: '600',
    flex: 1,
  },
});

export default OfflineIndicator;
