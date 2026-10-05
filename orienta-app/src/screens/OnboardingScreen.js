import React, { useRef, useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  Dimensions,
  Animated,
  AccessibilityInfo,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StorageService } from '../services/storage/StorageService';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import { HapticsService } from '../services/haptics/HapticsService';
import AccessibleButton from '../components/common/AccessibleButton';
import { COLORS, SPACING, BORDER_RADIUS, TYPOGRAPHY } from '../utils/constants';

const { width: SCREEN_W } = Dimensions.get('window');
const ONBOARDING_KEY = '@orienta:onboarding_done';

const SLIDES = [
  {
    key: 'welcome',
    icon: '🎧',
    title: 'Bienvenido a ORIENTA',
    body: 'Tu asistente de audio para el transporte público de Lima.\nTe guía de parada en parada con avisos de voz.',
    audio: 'Bienvenido a ORIENTA. Tu asistente de audio para el transporte público de Lima. Te guía de parada en parada con avisos de voz.',
  },
  {
    key: 'station',
    icon: '📍',
    title: 'Detectamos tu parada',
    body: 'Usamos tu GPS para encontrar la parada de bus más cercana. También puedes escribirla manualmente.',
    audio: 'Detectamos tu parada. Usamos tu GPS para encontrar la parada de bus más cercana. También puedes escribirla manualmente.',
  },
  {
    key: 'route',
    icon: '🚌',
    title: 'Elige tu ruta',
    body: 'Selecciona la línea que necesitas. Te decimos cuántas paradas faltan para llegar a tu destino.',
    audio: 'Elige tu ruta. Selecciona la línea que necesitas. Te decimos cuántas paradas faltan para llegar a tu destino.',
  },
  {
    key: 'audio',
    icon: '🔔',
    title: 'Avisos de voz y vibración',
    body: 'Recibes una alerta antes de llegar a tu parada. No necesitas mirar la pantalla en ningún momento.',
    audio: 'Avisos de voz y vibración. Recibes una alerta antes de llegar a tu parada. No necesitas mirar la pantalla en ningún momento.',
  },
  {
    key: 'ready',
    icon: '✅',
    title: '¡Todo listo!',
    body: 'Pulsa "Comenzar" para empezar tu primer viaje.',
    audio: 'Todo listo. Pulsa el botón Comenzar para empezar tu primer viaje.',
  },
];

const Slide = ({ item, isDark }) => {
  const textColor = isDark ? COLORS.textDark : COLORS.text;
  const subColor  = isDark ? COLORS.textSecondaryDark : COLORS.textSecondary;
  return (
    <View style={styles.slide} accessibilityElementsHidden importantForAccessibility="no">
      <Text style={styles.icon}>{item.icon}</Text>
      <Text style={[styles.slideTitle, { color: textColor }]}>{item.title}</Text>
      <Text style={[styles.slideBody, { color: subColor }]}>{item.body}</Text>
    </View>
  );
};

const Dots = ({ count, activeIndex, accentColor }) => (
  <View style={styles.dotsRow} accessibilityElementsHidden importantForAccessibility="no">
    {Array.from({ length: count }).map((_, i) => (
      <View
        key={i}
        style={[
          styles.dot,
          i === activeIndex
            ? { backgroundColor: accentColor, width: 20 }
            : { backgroundColor: COLORS.border },
        ]}
      />
    ))}
  </View>
);

const OnboardingScreen = ({ navigation }) => {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const listRef  = useRef(null);
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const [index, setIndex] = useState(0);

  const isLast = index === SLIDES.length - 1;

  // Narrar slide actual
  const narrateSlide = useCallback((i) => {
    const slide = SLIDES[i];
    AudioFeedbackService.anunciar(slide.audio);
  }, []);

  useEffect(() => {
    narrateSlide(0);
  }, [narrateSlide]);

  const goTo = useCallback(
    async (nextIndex) => {
      if (nextIndex < 0 || nextIndex >= SLIDES.length) return;
      await HapticsService.light();

      // fade out → scroll → fade in
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 120,
        useNativeDriver: true,
      }).start(() => {
        listRef.current?.scrollToIndex({ index: nextIndex, animated: false });
        setIndex(nextIndex);
        narrateSlide(nextIndex);
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }).start();
      });
    },
    [fadeAnim, narrateSlide]
  );

  const finish = useCallback(async () => {
    await HapticsService.medium();
    AudioFeedbackService.anunciar('Comenzando ORIENTA.');
    await StorageService.set(ONBOARDING_KEY, true);
    navigation.reset({ index: 0, routes: [{ name: 'Home' }] });
  }, [navigation]);

  const skip = useCallback(async () => {
    await HapticsService.light();
    AudioFeedbackService.anunciar('Tutorial omitido.');
    await StorageService.set(ONBOARDING_KEY, true);
    navigation.reset({ index: 0, routes: [{ name: 'Home' }] });
  }, [navigation]);

  // Sincronizar índice al hacer swipe manual
  const onViewableChange = useCallback(({ viewableItems }) => {
    if (viewableItems.length > 0) {
      const newIndex = viewableItems[0].index ?? 0;
      if (newIndex !== index) {
        setIndex(newIndex);
        narrateSlide(newIndex);
      }
    }
  }, [index, narrateSlide]);

  const viewConfig = useRef({ viewAreaCoveragePercentThreshold: 60 });

  const slide = SLIDES[index];

  const bgColor   = isDark ? COLORS.backgroundDark : COLORS.background;
  const textColor = isDark ? COLORS.textDark : COLORS.text;
  const subColor  = isDark ? COLORS.textSecondaryDark : COLORS.textSecondary;

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: bgColor }]} edges={['top', 'bottom']}>

      {/* ── SKIP (visible en todos menos el último) ─────────────────── */}
      <View style={styles.topBar}>
        <View style={styles.topBarLeft} />
        {!isLast && (
          <TouchableOpacity
            onPress={skip}
            style={styles.skipBtn}
            accessible
            accessibilityLabel="Omitir tutorial"
            accessibilityHint="Salta la introducción y abre la pantalla principal"
            accessibilityRole="button"
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <Text style={[styles.skipText, { color: subColor }]}>Omitir</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* ── SLIDES ──────────────────────────────────────────────────── */}
      <Animated.View style={[styles.slideWrapper, { opacity: fadeAnim }]}>
        {/* Región accesible centralizada: anuncia título + cuerpo */}
        <View
          style={StyleSheet.absoluteFill}
          accessible
          accessibilityLabel={`${slide.title}. ${slide.body}`}
          accessibilityRole="text"
          accessibilityLiveRegion="polite"
          pointerEvents="none"
        />
        <FlatList
          ref={listRef}
          data={SLIDES}
          keyExtractor={(item) => item.key}
          renderItem={({ item }) => <Slide item={item} isDark={isDark} />}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onViewableItemsChanged={onViewableChange}
          viewabilityConfig={viewConfig.current}
          getItemLayout={(_, i) => ({ length: SCREEN_W, offset: SCREEN_W * i, index: i })}
          scrollEventThrottle={16}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
      </Animated.View>

      {/* ── DOTS ────────────────────────────────────────────────────── */}
      <Dots count={SLIDES.length} activeIndex={index} accentColor={COLORS.primary} />

      {/* ── NAVEGACIÓN ──────────────────────────────────────────────── */}
      <View style={styles.navRow}>
        {/* Anterior — oculto en primer slide */}
        {index > 0 ? (
          <TouchableOpacity
            style={styles.prevBtn}
            onPress={() => goTo(index - 1)}
            accessible
            accessibilityLabel="Anterior"
            accessibilityHint={`Vuelve a: ${SLIDES[index - 1].title}`}
            accessibilityRole="button"
          >
            <Text style={[styles.prevText, { color: COLORS.primary }]}>←  Anterior</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.prevBtn} />
        )}

        {/* Siguiente / Comenzar */}
        {isLast ? (
          <AccessibleButton
            label="Comenzar"
            hint="Cierra el tutorial y abre la pantalla principal"
            onPress={finish}
            variant="primary"
            style={styles.nextBtn}
          />
        ) : (
          <AccessibleButton
            label="Siguiente"
            hint={`Ir a: ${SLIDES[index + 1].title}`}
            onPress={() => goTo(index + 1)}
            variant="primary"
            style={styles.nextBtn}
          />
        )}
      </View>

    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },

  // Top bar
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    height: 44,
  },
  topBarLeft: {
    width: 60,
  },
  skipBtn: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
  },
  skipText: {
    fontSize: 19,
    fontWeight: '500',
  },

  // Slides
  slideWrapper: {
    flex: 1,
  },
  slide: {
    width: SCREEN_W,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
    gap: SPACING.md,
  },
  icon: {
    fontSize: 80,
    lineHeight: 96,
    textAlign: 'center',
  },
  slideTitle: {
    fontSize: 30,
    fontWeight: 'bold',
    textAlign: 'center',
    lineHeight: 40,
  },
  slideBody: {
    fontSize: 22,
    textAlign: 'center',
    lineHeight: 32,
  },

  // Dots
  dotsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: SPACING.xs,
    paddingVertical: SPACING.md,
  },
  dot: {
    height: 8,
    borderRadius: 4,
    width: 8,
  },

  // Navegación inferior
  navRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.lg,
    gap: SPACING.md,
  },
  prevBtn: {
    width: 120,
    height: 56,
    justifyContent: 'center',
  },
  prevText: {
    fontSize: 20,
    fontWeight: '600',
  },
  nextBtn: {
    flex: 1,
    height: 56,
  },
});

export default OnboardingScreen;
