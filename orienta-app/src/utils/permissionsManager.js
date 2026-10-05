import {
  requestForegroundPermissionsAsync,
  requestBackgroundPermissionsAsync,
  getCurrentPositionAsync,
  PermissionStatus,
} from 'expo-location';
import { PermissionsAndroid, Platform } from 'react-native';

// ── Ubicación primer plano ───────────────────────────────────────────────────
export const requestLocationPermission = async () => {
  try {
    const { status } = await requestForegroundPermissionsAsync();
    return status === PermissionStatus.GRANTED;
  } catch (error) {
    console.error('Location permission error:', error);
    return false;
  }
};

// ── Ubicación segundo plano — necesaria para guiar con pantalla apagada ──────
export const requestBackgroundLocationPermission = async () => {
  try {
    const { status } = await requestBackgroundPermissionsAsync();
    return status === PermissionStatus.GRANTED;
  } catch (error) {
    console.error('Background location permission error:', error);
    return false;
  }
};

// ── Obtener posición actual (separado del flujo de permisos) ─────────────────
export const getCurrentLocation = async () => {
  try {
    return await getCurrentPositionAsync({ accuracy: 4 }); // Accuracy.High
  } catch (error) {
    console.error('Get location error:', error);
    return null;
  }
};

// ── Bluetooth — Android 12+ (API 31+) requiere permisos en runtime ───────────
export const requestBluetoothPermissions = async () => {
  if (Platform.OS !== 'android') return true; // iOS: controlado por info.plist

  if (Platform.Version < 31) return true; // Android < 12 no necesita runtime BT perms

  try {
    const granted = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
    ]);
    return (
      granted[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] === PermissionsAndroid.RESULTS.GRANTED &&
      granted[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN] === PermissionsAndroid.RESULTS.GRANTED
    );
  } catch (error) {
    console.error('Bluetooth permission error:', error);
    return false;
  }
};

// ── Micrófono — para comandos de voz durante navegación ─────────────────────
export const requestMicrophonePermission = async () => {
  if (Platform.OS !== 'android') return true; // iOS: controlado por info.plist

  try {
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      {
        title: 'Permiso de micrófono',
        message: 'ORIENTA puede usar el micrófono para comandos de voz durante la navegación.',
        buttonNegative: 'Cancelar',
        buttonPositive: 'Aceptar',
      }
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch (error) {
    console.error('Microphone permission error:', error);
    return false;
  }
};

// ── Orquestador: solicita todos los permisos al arrancar la app ──────────────
export const requestAllPermissions = async () => {
  const location = await requestLocationPermission();
  const backgroundLocation = location
    ? await requestBackgroundLocationPermission()
    : false;
  const bluetooth = await requestBluetoothPermissions();
  const microphone = await requestMicrophonePermission();

  return { location, backgroundLocation, bluetooth, microphone };
};
