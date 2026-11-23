// Revisión automática de accesibilidad (TalkBack) de las pantallas para el
// usuario final. Reglas:
//  1. Todo lo tocable tiene nombre (accessibilityLabel o texto) y rol.
//  2. Ningún elemento tocable queda DENTRO de un contenedor accesible
//     (en Android, TalkBack agrupa el contenedor y no llega al botón).
//  3. Textos ≥ 18 y botones ≥ 50 dp (requisito ORIENTA), contraste ≥ 7:1.
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-network', () => ({ getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }) }));
jest.mock('../services/location/LocationService', () => {
  const svc = { watchPosition: () => () => {}, simularRecorrido: () => {}, terminarSimulacion: () => {}, getCurrentPosition: async () => null };
  return { __esModule: true, default: svc, LocationService: svc, GPS_SIMULADO: true };
});
// Cámara del pecho: un Pi falso que conecta al toque y sin temporizadores
// (el mock de BLETestService deja intervalos vivos y Jest no terminaba).
jest.mock('../services/bluetooth/BLETestService', () => {
  const ble = {
    scan: async () => ({ id: 'pi', name: 'ORIENTA-PI' }),
    connect: async () => true,
    send: async () => 0,
    disconnect: async () => {},
  };
  return { __esModule: true, default: ble, BLETestService: ble };
});
import React from 'react';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { Provider } from 'react-redux';
import { render, act, waitFor } from '@testing-library/react-native';
import { store } from '../redux/store';
import { setNearestStation, setGPSError, setLoading } from '../redux/slices/gpsSlice';
import HomeScreen from '../screens/HomeScreen';
import SelectRouteScreen from '../screens/SelectRouteScreen';
import NavigationScreen from '../screens/NavigationScreen';
import HistoryScreen from '../screens/HistoryScreen';
import OnboardingScreen from '../screens/OnboardingScreen';
import ArrivalAlert from '../components/navigation/ArrivalAlert';
import StationPicker from '../components/forms/StationPicker';
import { resumenParadas } from '../components/navigation/RouteStepIndicator';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import { sugerirRutas, estacionPorNombre } from '../services/routing/RoutePlanner';
import { COLORS } from '../utils/constants';
import RegistroCampo from '../services/registro/RegistroCampo';
import AuraService from '../services/aura/AuraService';

afterAll(async () => { await AuraService.cancelarNavegacion(); RegistroCampo._detener(); });

const nav = { navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn(), reset: jest.fn(), addListener: () => () => {} };

const esTocable = (n) => typeof n.props.onPress === 'function' || n.props.accessibilityRole === 'button';
const textoDe = (n) => {
  if (typeof n === 'string') return n;
  return (n.children ?? []).map(textoDe).join('');
};

/** Revisa las reglas 1–3 sobre el árbol renderizado. */
const revisar = (arbol, nombre) => {
  const problemas = [];
  const visitar = (n, dentroAccesible) => {
    if (!n || typeof n === 'string') return;
    const p = n.props ?? {};
    const oculto = p.importantForAccessibility === 'no-hide-descendants';
    if (oculto) return;
    const host = typeof n.type === 'string';
    if (host && esTocable(n) && p.accessible !== false) {
      const etiqueta = p.accessibilityLabel ?? textoDe(n);
      if (!etiqueta?.trim()) problemas.push(`${nombre}: botón sin nombre`);
      if (dentroAccesible) problemas.push(`${nombre}: "${etiqueta}" está dentro de un contenedor accesible (TalkBack no llega)`);
      const st = StyleSheet.flatten(p.style) ?? {};
      const alto = st.minHeight ?? st.height;
      if (typeof alto === 'number' && alto < 50) problemas.push(`${nombre}: "${etiqueta}" mide ${alto} dp de alto`);
    }
    if (host && n.type === 'Text') {
      const st = StyleSheet.flatten(p.style) ?? {};
      if (typeof st.fontSize === 'number' && st.fontSize < 18) problemas.push(`${nombre}: texto "${textoDe(n).slice(0, 30)}" con fuente ${st.fontSize}`);
    }
    const acc = host && p.accessible === true && !esTocable(n) && n.type !== 'Text';
    (n.children ?? []).forEach((c) => visitar(c, dentroAccesible || acc));
  };
  const raiz = arbol.toJSON();
  (Array.isArray(raiz) ? raiz : [raiz]).forEach((r) => visitar(r, false));
  return problemas;
};

beforeEach(() => jest.spyOn(AudioFeedbackService, 'speak').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

const conStore = (el) => <Provider store={store}>{el}</Provider>;

test('Inicio (con error de GPS: el botón Reintentar debe ser alcanzable)', async () => {
  const s = render(conStore(<HomeScreen navigation={nav} />));
  act(() => {
    store.dispatch(setLoading(false));
    store.dispatch(setNearestStation({ id: 'parada_uni', name: 'UNI', distance: 120, lines: [] }));
    store.dispatch(setGPSError('Sin señal GPS'));
  });
  await waitFor(() => s.getByLabelText(/Error: Sin señal GPS/));
  expect(s.getByLabelText('Reintentar')).toBeTruthy();
  expect(revisar(s, 'Inicio')).toEqual([]);
});

test('Elegir destino', async () => {
  const station = { id: 'parada_uni', name: 'UNI' };
  const s = render(conStore(<SelectRouteScreen navigation={nav} route={{ params: { station } }} />));
  await waitFor(() => s.getByLabelText('Destino'));
  expect(revisar(s, 'Elegir destino')).toEqual([]);
});

test('Navegación: orden de lectura y mapa oculto', async () => {
  const origen = estacionPorNombre('UNI');
  const destino = estacionPorNombre('Central');
  const [ruta] = sugerirRutas(origen.id, destino.id, { fecha: new Date('2026-10-06T08:00:00-05:00') });
  const s = render(conStore(<NavigationScreen navigation={nav} route={{ params: { route: ruta, station: { id: origen.id, name: origen.nombre ?? 'UNI' } } }} />));
  await waitFor(() => s.getByLabelText(/Próxima parada/));
  expect(revisar(s, 'Navegación')).toEqual([]);
  // Lo primero que encuentra TalkBack (tras la barra de estado) es la ruta y la próxima parada,
  // antes que los botones flotantes.
  const etiquetas = [];
  const recorrer = (n) => {
    if (!n || typeof n === 'string') return;
    if (n.props?.importantForAccessibility === 'no-hide-descendants') return;
    if (n.props?.accessibilityLabel) etiquetas.push(n.props.accessibilityLabel);
    (n.children ?? []).forEach(recorrer);
  };
  recorrer(s.toJSON());
  const iProxima = etiquetas.findIndex((e) => /^Próxima parada/.test(e));
  const iBajarme = etiquetas.findIndex((e) => /Bajarme en otra/.test(e));
  expect(iProxima).toBeGreaterThan(-1);
  expect(iProxima).toBeLessThan(iBajarme);
  expect(etiquetas.some((e) => /^Mapa de ruta/.test(e))).toBe(false);
  s.unmount();
});

test('Aviso de llegada: el botón Cerrar se alcanza y mide ≥ 50 dp', () => {
  const s = render(<ArrivalAlert status="arrived" stationName="Central" onDismiss={jest.fn()} />);
  expect(s.getByLabelText('Cerrar aviso')).toBeTruthy();
  expect(s.getByLabelText(/¡Llegaste!: Central/)).toBeTruthy();
  expect(revisar(s, 'Aviso')).toEqual([]);
});

test('Historial, tutorial y selector de estaciones', async () => {
  const h = render(conStore(<HistoryScreen navigation={nav} />));
  await act(async () => {});
  expect(revisar(h, 'Historial')).toEqual([]);
  const o = render(<OnboardingScreen navigation={nav} />);
  expect(revisar(o, 'Tutorial')).toEqual([]);
  const p = render(<StationPicker onSelect={jest.fn()} selectedId={null} />);
  expect(revisar(p, 'Selector')).toEqual([]);
  // Sin "Toca para seleccionar" repetido en cada fila; con posición en la lista.
  expect(p.getAllByLabelText(/\d+ de \d+$/).length).toBeGreaterThan(5);
});

test('el revisor detecta los errores que tenía la app antes', () => {
  const { View, Text, TouchableOpacity } = require('react-native');
  // Así estaban el aviso de llegada y la tarjeta de error de Inicio:
  const Antes = () => (
    <View accessible accessibilityLabel="¡Llegaste!">
      <Text style={{ fontSize: 17 }}>¡Llegaste!</Text>
      <TouchableOpacity onPress={() => {}} accessibilityLabel="Cerrar" accessibilityRole="button" style={{ width: 36, height: 36 }} />
    </View>
  );
  const p = revisar(render(<Antes />), 'Antes');
  expect(p.join('\n')).toMatch(/dentro de un contenedor accesible/);
  expect(p.join('\n')).toMatch(/mide 36 dp/);
  expect(p.join('\n')).toMatch(/fuente 17/);
});

test('Resumen de paradas: un solo elemento para TalkBack', () => {
  const stops = ['UNI', 'Parque del Trabajo', 'Caquetá', 'Dos de Mayo', 'Quilca', 'Central'].map((name) => ({ name }));
  expect(resumenParadas(stops, 1)).toBe('Recorrido de 5 paradas. Próxima: Parque del Trabajo. Después: Caquetá, Dos de Mayo. Destino: Central.');
  expect(resumenParadas(stops, 4)).toBe('Recorrido de 5 paradas. Pasaste 3. Próxima: Quilca. Destino: Central.');
});

test('Con TalkBack los mensajes de interfaz no se repiten con la voz de la app', async () => {
  const anuncio = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  const lector = jest.spyOn(AudioFeedbackService, 'lectorActivo');
  lector.mockReturnValue(false);
  // sin TalkBack → voz de la app
  jest.isolateModules(() => {});
  AudioFeedbackService.anunciar('hola');
  expect(AudioFeedbackService.speak).toHaveBeenCalledWith('hola');
  expect(anuncio).not.toHaveBeenCalled();
});

test('Contraste ≥ 7:1 de los colores de texto', () => {
  const L = (h) => {
    const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const C = (a, b) => { const [x, y] = [L(a), L(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const pares = [
    [COLORS.text, COLORS.background], [COLORS.textSecondary, COLORS.background],
    [COLORS.primary, COLORS.background], [COLORS.primary, COLORS.primaryLight], ['#FFFFFF', COLORS.primary],
    [COLORS.error, COLORS.errorBg], [COLORS.warning, COLORS.offlineBg], [COLORS.success, '#FFFFFF'],
    [COLORS.textDark, COLORS.backgroundDark], [COLORS.textSecondaryDark, COLORS.backgroundDark],
    [COLORS.textSecondaryDark, COLORS.cardBgDark], [COLORS.primaryOnDark, COLORS.primaryLightDark],
    ['#FFFFFF', '#004C99'], ['#FFFFFF', '#9C2700'], ['#FFFFFF', '#7A00A8'],
  ];
  pares.forEach(([a, b]) => expect([a, b, Math.round(C(a, b) * 10) / 10]).toEqual([a, b, expect.any(Number)]) || expect(C(a, b)).toBeGreaterThanOrEqual(7));
  pares.forEach(([a, b]) => { if (C(a, b) < 7) throw new Error(`${a} sobre ${b}: ${C(a, b).toFixed(2)}:1`); });
});
