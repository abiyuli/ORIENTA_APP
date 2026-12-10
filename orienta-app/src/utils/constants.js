// Contraste mínimo 7:1 (WCAG AAA, requisito de ORIENTA) del texto sobre su
// fondo habitual. Valores anteriores en constants.js.antes-a11y.
export const COLORS = {
  primary: '#004499',          // 9.2:1 sobre blanco, 7.8:1 sobre primaryLight
  primaryOnDark: '#B0D0FF',    // texto "azul" en modo oscuro
  primaryLight: '#E0EEFF',
  primaryLightDark: '#1A2E50',
  secondary: '#444444',
  background: '#FFFFFF',
  backgroundDark: '#1A1A2E',
  text: '#111111',
  textDark: '#FFFFFF',
  textSecondary: '#444444',
  textSecondaryDark: '#C8C8E0', // 10.4:1 sobre backgroundDark
  error: '#9A0000',             // 7.4:1 sobre errorBg
  errorBg: '#FFE5E5',
  warning: '#7A3C00',           // 7.7:1 sobre offlineBg
  success: '#005A2B',           // 8.4:1 sobre blanco
  offline: '#7A3C00',
  offlineBg: '#FFF3E0',
  border: '#CCCCCC',
  borderDark: '#3A3A5E',
  cardBgDark: '#2A2A3E',
  surfaceDark: '#1E3A5F',
  headerBgDark: '#16162A',
};

export const TYPOGRAPHY = {
  title:       { fontSize: 40, fontWeight: 'bold', lineHeight: 50 },
  stationName: { fontSize: 32, fontWeight: 'bold', lineHeight: 42 },
  subtitle:    { fontSize: 26,                     lineHeight: 34 },
  body:        { fontSize: 22,                     lineHeight: 30 },
  small:       { fontSize: 20,                     lineHeight: 28 },
};

export const SPACING = {
  xs:  6,
  sm:  12,
  md:  20,
  lg:  32,
  xl:  48,
};

export const BORDER_RADIUS = {
  sm:  8,
  md:  12,
  lg:  16,
};

export const BUTTON_HEIGHT = {
  primary:   84,
  secondary: 72,
};

import { Platform } from 'react-native';

// Cross-platform shadow: boxShadow en web, shadow* en native
export const SHADOW = {
  sm: Platform.select({
    web:     { boxShadow: '0 1px 3px rgba(0,0,0,0.07)' },
    default: { shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.07, shadowRadius: 3, elevation: 2 },
  }),
  md: Platform.select({
    web:     { boxShadow: '0 2px 6px rgba(0,0,0,0.10)' },
    default: { shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.10, shadowRadius: 6, elevation: 4 },
  }),
  lg: Platform.select({
    web:     { boxShadow: '0 4px 12px rgba(0,0,0,0.15)' },
    default: { shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.15, shadowRadius: 12, elevation: 8 },
  }),
  xl: Platform.select({
    web:     { boxShadow: '0 4px 12px rgba(0,0,0,0.20)' },
    default: { shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.20, shadowRadius: 12, elevation: 12 },
  }),
};

export const LINE_COLORS = {
  // Texto blanco encima: todos ≥ 7:1 (antes 1, 2, 3, 5, 6, 8 y 9 no llegaban).
  '1':  '#9A0000',
  '2':  '#004499',
  '3':  '#8A3300',
  '4':  '#8800BB',
  '5':  '#00566B',
  '6':  '#99003F',
  '7':  '#005500',
  '8':  '#7A3C00',
  '9':  '#005A2B',
  '10': '#003366',
};
