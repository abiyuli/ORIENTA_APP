import React from 'react';
import { Pressable, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { HapticsService } from '../../services/haptics/HapticsService';
import { useAccessibilityProps } from '../../utils/accessibility';
import { COLORS, TYPOGRAPHY, SPACING, BUTTON_HEIGHT, BORDER_RADIUS } from '../../utils/constants';

const AccessibleButton = ({
  label,
  hint,
  onPress,
  variant = 'primary',  // 'primary' | 'secondary'
  loading = false,
  disabled = false,
  style,
  children,
}) => {
  const a11yProps = useAccessibilityProps(label, hint);

  const handlePress = async () => {
    if (disabled || loading) return;
    await (variant === 'primary' ? HapticsService.medium() : HapticsService.light());
    onPress?.();
  };

  return (
    <Pressable
      onPress={handlePress}
      disabled={disabled || loading}
      {...a11yProps}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        variant === 'primary' ? styles.primary : styles.secondary,
        pressed && styles.pressed,
        (disabled || loading) && styles.disabled,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator
          color={variant === 'primary' ? '#FFFFFF' : COLORS.primary}
          size="small"
        />
      ) : children ? (
        children
      ) : (
        <Text style={variant === 'primary' ? styles.labelPrimary : styles.labelSecondary}>
          {label}
        </Text>
      )}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  base: {
    borderRadius: BORDER_RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  primary: {
    backgroundColor: COLORS.primary,
    height: BUTTON_HEIGHT.primary,
  },
  secondary: {
    height: BUTTON_HEIGHT.secondary,
    borderWidth: 1.5,
    borderColor: COLORS.secondary,
  },
  pressed: {
    opacity: 0.75,
  },
  disabled: {
    opacity: 0.45,
  },
  labelPrimary: {
    ...TYPOGRAPHY.subtitle,
    fontWeight: 'bold',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  labelSecondary: {
    ...TYPOGRAPHY.subtitle,
    color: COLORS.secondary,
  },
});

export { AccessibleButton };
export default AccessibleButton;
