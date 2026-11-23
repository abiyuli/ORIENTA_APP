jest.setTimeout(20000); // en PCs lentas (compilar-y-probar.bat) pasaba de 5 s
// "Grabar mapa nuevo" en la pantalla Prueba guía interior.
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo-file-system', () => ({}));
import React from 'react';
import { Alert } from 'react-native';
import { Provider } from 'react-redux';
import { render, fireEvent, act, waitFor } from '@testing-library/react-native';
import { store } from '../../redux/store';
import PruebaInteriorScreen from '../PruebaInteriorScreen';
import RegistroCampo from '../../services/registro/RegistroCampo';
import AuraService from '../../services/aura/AuraService';
import MapaGrabado from '../../services/aura/MapaGrabado';
import { AudioFeedbackService } from '../../services/audio/AudioFeedbackService';
import { setAuraEstado } from '../../redux/slices/auraSlice';
import estadoMock from '../../data/aura/mock_estado.json';

afterAll(async () => { await AuraService.cancelarNavegacion(); RegistroCampo._detener(); });

const en = (x, y) => act(() => {
  store.dispatch(setAuraEstado({
    ...estadoMock,
    interior: { ...estadoMock.interior, navegando: false, inercial: { ...estadoMock.interior.inercial, x, y, nivel: 0, posicionFijada: true } },
  }));
});

test('graba entrada, pasillo y embarque unidos en espina, y lo deja en curso', async () => {
  jest.spyOn(AudioFeedbackService, 'speak').mockImplementation(() => {});
  jest.spyOn(AudioFeedbackService, 'leerAhora').mockImplementation(() => {});
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, b) => b[b.length - 1].onPress?.());
  const s = render(<Provider store={store}><PruebaInteriorScreen navigation={{ goBack: jest.fn() }} /></Provider>);
  await waitFor(() => expect(s.getByText(/Estación UNI ·/)).toBeTruthy());

  en(0, 0);
  fireEvent.press(s.getByLabelText('Empezar mapa nuevo aquí'));
  expect(s.getByText(/1\. Entrada de la estación \(origen\)/)).toBeTruthy();

  en(0, 12);
  fireEvent.press(s.getByLabelText('📍 Guardar punto aquí'));     // Pasillo 1 (nombre sugerido)
  fireEvent.press(s.getByLabelText('Tipo: embarque'));
  fireEvent.changeText(s.getByLabelText('Nombre del punto'), 'Embarque Norte 1 (Línea A)');
  en(-3, 12);
  fireEvent.press(s.getByLabelText('📍 Guardar punto aquí'));

  expect(s.getByText(/2\. Pasillo 1 \(referencia\).*unido a Entrada de la estación \(12\.0 m\)/)).toBeTruthy();
  expect(s.getByText(/3\. Embarque Norte 1 \(Línea A\) \(destino\).*unido a Pasillo 1 \(3\.0 m\)/)).toBeTruthy();
  expect(AudioFeedbackService.leerAhora).toHaveBeenLastCalledWith('Guardado Embarque Norte 1 (Línea A), unido a Pasillo 1.');

  await waitFor(async () => expect((await MapaGrabado.cargarEnCurso())?.grabacion?.puntos).toHaveLength(3));

  // Usar en la app: queda guardado y se recarga el mapa.
  const recargar = jest.spyOn(AuraService, 'cargarMapa');
  await act(async () => { fireEvent.press(s.getByLabelText('Usar este mapa en la app')); });
  await waitFor(() => expect(recargar).toHaveBeenCalled());
  const usado = await MapaGrabado.cargarParaApp();
  expect(usado.zona.puntos).toHaveLength(3);
  expect(usado.zona.conexiones).toHaveLength(2);
  const mapaCargado = recargar.mock.calls[recargar.mock.calls.length - 1][0];
  const uni = mapaCargado.centros.find((c) => c.id === usado.centroId);
  expect(uni.zonas[0].id).toBe(usado.zona.id);
});
