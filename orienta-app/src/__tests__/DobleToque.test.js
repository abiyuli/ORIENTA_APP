// Elegir estación con dos toques; un toque solo dice su nombre.
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import StationPicker from '../components/forms/StationPicker';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';

beforeEach(() => {
  jest.spyOn(AudioFeedbackService, 'speak').mockImplementation(() => {});
  jest.spyOn(AudioFeedbackService, 'lectorActivo').mockReturnValue(false);
});
afterEach(() => jest.restoreAllMocks());

test('selector: 1 toque lee el nombre, 2 toques eligen', () => {
  const onSelect = jest.fn();
  const s = render(<StationPicker onSelect={onSelect} selectedId={null} />);
  const [fila] = s.getAllByLabelText(/ 1 de \d+$/);
  fireEvent.press(fila);
  expect(onSelect).not.toHaveBeenCalled();
  expect(AudioFeedbackService.speak).toHaveBeenLastCalledWith(expect.stringMatching(/Toca dos veces para elegirla/));
  fireEvent.press(fila);
  expect(onSelect).toHaveBeenCalledTimes(1);
});

test('selector con TalkBack: la activación elige directo', () => {
  AudioFeedbackService.lectorActivo.mockReturnValue(true);
  const onSelect = jest.fn();
  const s = render(<StationPicker onSelect={onSelect} selectedId={null} />);
  fireEvent.press(s.getAllByLabelText(/ 1 de \d+$/)[0]);
  expect(onSelect).toHaveBeenCalledTimes(1);
});

test('Elegir favoritas: dos toques en una tarjeta la marcan ★', async () => {
  const { Provider } = require('react-redux');
  const { store } = require('../redux/store');
  const { act } = require('@testing-library/react-native');
  const ElegirFavoritasScreen = require('../screens/ElegirFavoritasScreen').default;
  const nav = { navigate: jest.fn(), goBack: jest.fn() };
  const s = render(
    <Provider store={store}>
      <ElegirFavoritasScreen navigation={nav} route={{ params: { station: { id: 'parada_uni', name: 'UNI' } } }} />
    </Provider>
  );
  const tarjeta = s.getAllByLabelText(/paradas$/)[0];
  await act(async () => { fireEvent.press(tarjeta); });
  expect(store.getState().favorites.items).toHaveLength(0);
  await act(async () => { fireEvent.press(tarjeta); });
  expect(store.getState().favorites.items).toHaveLength(1);
  // Elegirla otra vez (dos toques) la quita, y la tarjeta sigue a la vista.
  const fav = s.getAllByLabelText(/^Favorita: /)[0];
  await act(async () => { fireEvent.press(fav); });
  await act(async () => { fireEvent.press(fav); });
  expect(store.getState().favorites.items).toHaveLength(0);
  expect(s.getAllByLabelText(/paradas$/).length).toBeGreaterThan(0);
});

test('Historial simulado: 2 viajes con paradas reales', () => {
  const { viajesSimulados } = require('../data/historialSimulado');
  const v = viajesSimulados();
  expect(v).toHaveLength(2);
  // un expreso puede ir directo
  v.forEach((t) => { expect(t.simulado).toBe(true); expect(t.stopsCompleted.length).toBeGreaterThanOrEqual(2); });
});
