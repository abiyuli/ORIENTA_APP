import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useAccessibilityProps } from '../../utils/accessibility';
import { COLORS, TYPOGRAPHY, SPACING, BORDER_RADIUS } from '../../utils/constants';

const TYPE_COLORS = {
  info:    { bg: COLORS.primaryLight,  text: COLORS.primary, border: COLORS.primary },
  warning: { bg: '#FFF3E0',            text: COLORS.warning,  border: COLORS.warning },
  error:   { bg: COLORS.errorBg,       text: COLORS.error,    border: COLORS.error   },
  success: { bg: '#E6F9EF',            text: COLORS.success,  border: COLORS.success },
};

const AlertCard = ({ type = 'info', title, message, onClose }) => {
  const palette = TYPE_COLORS[type] ?? TYPE_COLORS.info;
  const closeProps = useAccessibilityProps('Cerrar alerta', `Cierra la alerta: ${title}`);

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: palette.bg, borderLeftColor: palette.border },
      ]}
    >
      {/* Solo el contenido es accesible (no el contenedor), para que TalkBack
          también pueda llegar al botón Cerrar. */}
      <View
        style={styles.content}
        accessible
        accessibilityRole="alert"
        accessibilityLabel={`${type === 'error' ? 'Error' : type === 'warning' ? 'Advertencia' : 'Info'}: ${title}. ${message ?? ''}`}
      >
        <Text style={[styles.title, { color: palette.text }]}>{title}</Text>
        {message ? (
          <Text style={[styles.message, { color: palette.text }]}>{message}</Text>
        ) : null}
      </View>

      {onClose && (
        <TouchableOpacity
          onPress={onClose}
          {...closeProps}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.closeBtn}
        >
          <Text style={[styles.closeIcon, { color: palette.text }]} accessible={false} importantForAccessibility="no">✕</Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    borderRadius: BORDER_RADIUS.lg,
    borderLeftWidth: 4,
    padding: SPACING.md,
    marginVertical: SPACING.xs,
    flexDirection: 'row',
    alignItems: 'center',
  },
  content: {
    flex: 1,
    gap: SPACING.xs,
  },
  title: {
    ...TYPOGRAPHY.subtitle,
    fontWeight: 'bold',
  },
  message: {
    ...TYPOGRAPHY.body,
  },
  closeBtn: {
    minWidth: 52,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeIcon: {
    fontSize: 22,
    fontWeight: 'bold',
  },
});

export { AlertCard };
export default AlertCard;
