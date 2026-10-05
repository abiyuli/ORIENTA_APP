import React, { useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Animated,
  AccessibilityInfo,
  useColorScheme,
} from 'react-native';
import { COLORS, SPACING, BORDER_RADIUS, TYPOGRAPHY, SHADOW } from '../../utils/constants';
import { formatDistance } from '../../utils/formatters';

const CONFIG = {
  approaching: {
    title: 'Aproximándote',
    subtitle: 'Prepárate para bajar',
    borderColor: '#FFCC00',
    bgColor: '#FFFDE7',
    bgColorDark: '#3A3000',
    icon: '⚠',
    titleColor: '#5C4A00', // 8.4:1 (antes #9A7D00, 3.9:1)
    titleDark: '#FFD54F',
    autoDismissMs: 8000,
  },
  arrived: {
    title: '¡Llegaste!',
    subtitle: 'Esta es tu parada',
    borderColor: '#00CC66',
    bgColor: '#E8F5E9',
    bgColorDark: '#002A15',
    icon: '✓',
    titleColor: '#004D22', // ≥ 7:1 también en modo oscuro con titleDark
    titleDark: '#66DD99',
    autoDismissMs: null,
  },
};

const ArrivalAlert = ({ status, stationName, distanceMeters, onDismiss }) => {
  const slideY = useRef(new Animated.Value(120)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const isDark = useColorScheme() === 'dark';

  const cfg = CONFIG[status] ?? CONFIG.approaching;
  const bgColor = isDark ? cfg.bgColorDark : cfg.bgColor;

  useEffect(() => {
    Animated.parallel([
      Animated.spring(slideY, { toValue: 0, useNativeDriver: true, tension: 60, friction: 8 }),
      Animated.timing(opacity, { toValue: 1, duration: 250, useNativeDriver: true }),
    ]).start();

    // Sin announceForAccessibility: la pantalla de navegación ya lo dice en
    // voz alta (y debe sonar aunque la pantalla esté apagada). Con los dos, el
    // usuario de TalkBack lo oía repetido.

    if (cfg.autoDismissMs) {
      const t = setTimeout(onDismiss, cfg.autoDismissMs);
      return () => clearTimeout(t);
    }
  }, [status]);

  return (
    <Animated.View
      style={[
        styles.container,
        { borderColor: cfg.borderColor, backgroundColor: bgColor },
        { transform: [{ translateY: slideY }], opacity },
      ]}
      // El contenedor NO es accesible: si lo fuera, TalkBack agruparía todo
      // y no podría llegar al botón Cerrar (la alerta "Llegaste" no se cierra sola).
    >
      {/* Barra de color — decorativa */}
      <View
        style={[styles.colorBar, { backgroundColor: cfg.borderColor }]}
        accessible={false}
        importantForAccessibility="no"
      />

      <View
        style={styles.body}
        accessible
        accessibilityRole="alert"
        accessibilityLabel={`${cfg.title}: ${stationName}. ${distanceMeters ? `${formatDistance(distanceMeters)}. ` : ''}${cfg.subtitle}.`}
      >
        <Text style={styles.icon}>{cfg.icon}</Text>
        <View style={styles.textBlock}>
          <Text style={[styles.title, { color: isDark ? cfg.titleDark : cfg.titleColor }]}>
            {cfg.title}
          </Text>
          <Text style={[styles.stationName, { color: isDark ? COLORS.textDark : COLORS.text }]}>{stationName}</Text>
          <Text style={[styles.subtitle, { color: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary }]}>
            {distanceMeters ? `${formatDistance(distanceMeters)} · ` : ''}{cfg.subtitle}
          </Text>
        </View>
      </View>

      <TouchableOpacity
        style={styles.dismissBtn}
        onPress={onDismiss}
        accessible={true}
        accessibilityLabel="Cerrar aviso"
        accessibilityRole="button"
      >
        <Text style={styles.dismissText} accessible={false} importantForAccessibility="no">✕</Text>
      </TouchableOpacity>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: SPACING.lg,
    right: SPACING.lg,
    top: 80,
    borderRadius: BORDER_RADIUS.lg,
    borderWidth: 2,
    overflow: 'hidden',
    ...SHADOW.lg,
  },
  colorBar: {
    height: 5,
    width: '100%',
  },
  body: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.md,
    gap: SPACING.md,
  },
  icon: {
    fontSize: 32,
  },
  textBlock: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 20,
    fontWeight: 'bold',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  stationName: {
    fontSize: 24,
    fontWeight: 'bold',
  },
  subtitle: {
    fontSize: 20,
  },
  dismissBtn: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 56,   // ≥ 50 dp (requisito); antes 36
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissText: {
    fontSize: 20,
    color: COLORS.textSecondary,
  },
});

export default ArrivalAlert;
