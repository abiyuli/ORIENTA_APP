jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import LegalScreen, { legalAceptado } from '../LegalScreen';
import { StorageService } from '../../services/storage/StorageService';
import { AudioFeedbackService } from '../../services/audio/AudioFeedbackService';
import { LEGAL_KEY, LEGAL_VERSION, POLITICA, TERMINOS } from '../../data/legal';

beforeEach(() => jest.spyOn(AudioFeedbackService, 'anunciar').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());
const nav = () => ({ reset: jest.fn(), goBack: jest.fn(), navigate: jest.fn() });

test('la primera vez lee el resumen y, al aceptar, guarda la versión y va al tutorial', async () => {
  expect(await legalAceptado()).toBe(false);
  const n = nav();
  const s = render(<LegalScreen navigation={n} route={{ params: {} }} />);
  expect(AudioFeedbackService.anunciar).toHaveBeenCalled();
  fireEvent.press(s.getByLabelText('Acepto y continuar'));
  await waitFor(() => expect(n.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Onboarding' }] }));
  expect((await StorageService.get(LEGAL_KEY)).version).toBe(LEGAL_VERSION);
  expect(await legalAceptado()).toBe(true);
});

test('«No acepto» explica que hace falta aceptar y no avanza', async () => {
  const n = nav();
  const s = render(<LegalScreen navigation={n} route={{ params: {} }} />);
  fireEvent.press(s.getByLabelText('No acepto'));
  expect(await s.findByText(/necesitas aceptar/)).toBeTruthy();
  expect(n.reset).not.toHaveBeenCalled();
});

test('desde Inicio es solo lectura y muestra los textos completos', async () => {
  const n = nav();
  const s = render(<LegalScreen navigation={n} route={{ params: { soloLectura: true } }} />);
  expect(s.queryByLabelText('Acepto y continuar')).toBeNull();
  fireEvent.press(s.getByLabelText('Leer la política de privacidad'));
  expect(await s.findByText(POLITICA()[0].titulo)).toBeTruthy();
  fireEvent.press(s.getByLabelText('Leer los términos de servicio'));
  expect(await s.findByText(TERMINOS()[1].titulo)).toBeTruthy();
  fireEvent.press(s.getByLabelText('Volver'));
  await waitFor(() => expect(n.goBack).toHaveBeenCalled());
});
