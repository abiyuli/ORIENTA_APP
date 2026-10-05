import { Vibration, Platform } from 'react-native';
import * as Haptics from 'expo-haptics';

// On Android, expo-haptics.impactAsync uses system haptic feedback (View.performHapticFeedback),
// which is subtle and can be disabled in device settings. The Vibration API uses the
// physical vibration motor directly and respects the VIBRATE permission declared in app.json.
const isAndroid = Platform.OS === 'android';

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

export const HapticsService = {
  light: async () => {
    if (isAndroid) {
      Vibration.vibrate(40);
    } else {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  },

  medium: async () => {
    if (isAndroid) {
      Vibration.vibrate(80);
    } else {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
  },

  heavy: async () => {
    if (isAndroid) {
      Vibration.vibrate(120);
    } else {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    }
  },

  // Double pulse — used in SelectRouteScreen, HistoryScreen
  doublePulse: async () => {
    if (isAndroid) {
      Vibration.vibrate([0, 80, 120, 80]);
    } else {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      await delay(120);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
  },

  // Triple pulse — used on stop advance
  triple: async () => {
    if (isAndroid) {
      Vibration.vibrate([0, 80, 100, 80, 100, 80]);
    } else {
      for (let i = 0; i < 3; i++) {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        if (i < 2) await delay(100);
      }
    }
  },

  // Crescendo — approaching destination
  crescendo: async () => {
    if (isAndroid) {
      Vibration.vibrate([0, 40, 50, 70, 100, 100, 150, 120]);
    } else {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      await delay(50);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      await delay(100);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
      await delay(150);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    }
  },

  // Long pulse — arrival
  longPulse: async () => {
    if (isAndroid) {
      Vibration.vibrate([0, 120, 100, 120, 100, 120, 100, 120, 100, 120]);
    } else {
      for (let i = 0; i < 5; i++) {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
        await delay(100);
      }
    }
  },
};
