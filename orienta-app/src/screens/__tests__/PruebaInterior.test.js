jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo-file-system', () => ({}));
import React from 'react';
import { Alert } from 'react-native';
import { Provider } from 'react-redux';
import { render, fireEvent, act, waitFor } from '@testing-library/react-native';
import { store } from '../../redux/store';
import PruebaInteriorScreen from '../PruebaInteriorScreen';
import MiniMapaInterior from '../../components/navigation/MiniMapaInterior';
import RegistroCampo from '../../services/registro/RegistroCampo';
import AuraService from '../../services/aura/AuraService';
import { AudioFeedbackService } from '../../services/audio/AudioFeedbackService';
import { setAuraEstado } from '../../redux/slices/auraSlice';
import estadoMock from '../../data/aura/mock_estado.json';

afterAll(async () => { await AuraService.cancelarNavegacion(); RegistroCampo._detener(); });

// El diálogo de confirmación: elegir la opción indicada.
const responderAlerta = (indice) =>
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, botones) => botones[indice].onPress?.());

const conPosicion = (x, y) => ({
  ...estadoMock,
  interior: { ...estadoMock.interior, navegando: false, inercial: { ...estadoMock.interior.inercial, x, y, posicionFijada: true } },
});

test('MiniMapa sin puntos y con ruta', () => {
  render(<MiniMapaInterior puntos={[]} ancho={300} />);
  const s = render(<MiniMapaInterior puntos={[{ id: 'a', nombre: 'A', tipo: 'origen', x: 0, y: 0 }, { id: 'b', nombre: 'Embarque B', tipo: 'destino', x: 20, y: -10 }]}
    ruta={[{ x: 0, y: 0 }, { x: 20, y: -10 }]} rastro={[{ x: 1, y: 0 }, { x: 2, y: -1 }]} actual={{ x: 2, y: -1, rumbo: 120 }} ancho={300} />);
  expect(s.getByText('N ↑')).toBeTruthy();
});

describe('Estoy aquí', () => {
  let confirmar;
  let hablar;
  beforeEach(() => {
    confirmar = jest.spyOn(AuraService, 'confirmarPosicion');
    hablar = jest.spyOn(AudioFeedbackService, 'speak').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  const montar = async () => {
    const s = render(<Provider store={store}><PruebaInteriorScreen navigation={{ goBack: jest.fn() }} /></Provider>);
    await waitFor(() => expect(s.getByText(/Estación UNI ·/)).toBeTruthy());
    return s;
  };

  test('si responde "No", no toca la posición', async () => {
    responderAlerta(0);
    const s = await montar();
    await act(async () => { fireEvent.press(s.getByLabelText(/Estoy aquí: Embarque sur 1/)); });
    expect(Alert.alert).toHaveBeenCalledWith('Estoy aquí', expect.stringContaining('Embarque sur 1'), expect.any(Array));
    expect(confirmar).not.toHaveBeenCalled();
  });

  test('sin posición previa: arranca el seguimiento ahí (sin error inventado)', async () => {
    act(() => { store.dispatch(setAuraEstado({ ...estadoMock, interior: { ...estadoMock.interior, navegando: false, inercial: { ...estadoMock.interior.inercial, x: 0, y: 0, posicionFijada: false } } })); });
    responderAlerta(1);
    const s = await montar();
    await act(async () => { fireEvent.press(s.getByLabelText(/Estoy aquí: Embarque sur 1/)); });
    expect(confirmar).toHaveBeenCalledWith('pt_4231dc5af819');
    expect(hablar).toHaveBeenLastCalledWith('Empiezo a seguirte desde Embarque sur 1 (Línea A).');
    expect(s.getByText(/seguimiento iniciado aquí/)).toBeTruthy();
  });

  test('con deriva: dice y muestra cuántos metros estaba equivocada la app', async () => {
    // La app cree estar 3 m al este y 4 m al norte del embarque sur 1 → error 5 m.
    act(() => { store.dispatch(setAuraEstado(conPosicion(15.528114957747366 + 3, -8.761184099641383 + 4))); });
    responderAlerta(1);
    const s = await montar();
    await act(async () => { fireEvent.press(s.getByLabelText(/Estoy aquí: Embarque sur 1/)); });
    expect(confirmar).toHaveBeenCalledWith('pt_4231dc5af819');
    expect(hablar).toHaveBeenLastCalledWith('Corregido en Embarque sur 1 (Línea A). Error de 5.0 metros.');
    expect(s.getByText(/la app estaba a 5.0 m/)).toBeTruthy();
  });

  test('si el algoritmo rechaza el punto, avisa y no muestra corrección', async () => {
    confirmar.mockResolvedValue(false);
    responderAlerta(1);
    const s = await montar();
    await act(async () => { fireEvent.press(s.getByLabelText(/Estoy aquí: Entrada/)); });
    expect(hablar).toHaveBeenLastCalledWith('No se pudo corregir la posición.');
    expect(s.queryByText(/Última corrección/)).toBeNull();
  });
});

test('flujo completo: destino, guía, tramo', async () => {
  const s = render(<Provider store={store}><PruebaInteriorScreen navigation={{ goBack: jest.fn() }} /></Provider>);
  await waitFor(() => expect(s.getByText(/Estación UNI ·/)).toBeTruthy());
  fireEvent.press(s.getByLabelText(/Usar Embarque sur 1 \(Línea A\) como destino/));
  act(() => { store.dispatch(setAuraEstado(estadoMock)); });
  expect(s.getByText('Ubicado')).toBeTruthy();
  expect(s.getByText('18.38 m')).toBeTruthy();
  await act(async () => { fireEvent.press(s.getByLabelText(/Guiar a Embarque sur 1/)); });
  await act(async () => { fireEvent.press(s.getByLabelText('Marcar inicio')); });
  await act(async () => { fireEvent.press(s.getByLabelText('Leer resultado')); });
  expect(s.getByText(/0.00 m en 0 pasos/)).toBeTruthy();
});
