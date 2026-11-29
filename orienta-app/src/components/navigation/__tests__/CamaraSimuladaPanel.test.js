// Panel «🎥 Simular cámara» (edición Calibración): activa la cámara simulada y entrega letreros.
jest.mock('../../../services/registro/RegistroCampo', () => ({ __esModule: true, default: { anotar: jest.fn() } }));
jest.mock('../../../services/bluetooth/BLETestService', () => ({
  __esModule: true,
  default: { scan: async () => { throw new Error('sin Pi'); }, connect: async () => {}, send: async () => {}, disconnect: async () => {} },
}));
jest.mock('../../../services/haptics/HapticsService', () => ({ HapticsService: new Proxy({}, { get: () => jest.fn() }) }));

import React from 'react';
import { render, fireEvent, act } from '@testing-library/react-native';
import CamaraSimuladaPanel from '../CamaraSimuladaPanel';
import VisionService from '../../../services/vision/VisionService';
import mapa from '../../../data/aura/aura_mapas.json';

const CENTRAL = mapa.centros.flatMap((c) => c.zonas).find((z) => z.id === 'zn_central_rev');
const punto = (id) => CENTRAL.puntos.find((p) => p.id === id);

test('activa la simulación y entrega el letrero elegido a la distancia elegida', () => {
  const recibidos = [];
  const quitar = VisionService.alMensaje((m) => recibidos.push(m));
  const soltar = VisionService.usar(); // como en un viaje
  const n3 = punto('pt_central_N3');
  const pantalla = render(
    <CamaraSimuladaPanel bottom={0} puntos={CENTRAL.puntos} posicion={{ x: n3.x, y: n3.y + 3, posicionFijada: true }} objetivo={punto('pt_central_N2')} />,
  );

  fireEvent.press(pantalla.getByLabelText('Cámara simulada desactivada'));
  expect(VisionService.simulada()).toBe(true);
  expect(pantalla.getByLabelText('Cámara simulada activada')).toBeTruthy();

  fireEvent.press(pantalla.getByLabelText(/^Simular lo que ve la cámara/));
  fireEvent.press(pantalla.getByLabelText('Letrero a 2 metros'));
  fireEvent.press(pantalla.getByLabelText(`Letrero ${n3.nombre} a 2 metros`));
  expect(recibidos).toHaveLength(1);
  expect(recibidos[0]).toMatchObject({ t: 'letrero', punto: n3.id, coincide: false, simulado: true });

  fireEvent.press(pantalla.getByLabelText(/^Simular lo que ve la cámara/));
  fireEvent.press(pantalla.getByLabelText('Persona en el camino'));
  expect(recibidos[1]).toMatchObject({ t: 'camino', estado: 'obstruido' });

  act(() => { fireEvent.press(pantalla.getByLabelText('Cámara simulada activada')); });
  expect(VisionService.simulada()).toBe(false);
  soltar();
  quitar();
});
