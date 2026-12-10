import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import FlechaGuia from '../FlechaGuia';
import { auditarContraste } from '../../../utils/contraste';

const interior = {
  navegando: true, llegada: false, progresoM: 0, restanteM: 12,
  inercial: { x: 0, y: 0, rumbo: 90 },
  ruta: { puntos: [{ id: 'a', nombre: 'Entrada', x: 0, y: 0 }, { id: 'b', nombre: 'Embarque Norte 1 (Línea A)', x: 0, y: 12 }] },
};

test('el botón enciende la flecha, que apunta y dice hacia dónde girar', async () => {
  const s = render(<FlechaGuia bottom={100} interior={interior} />);
  expect(s.queryByText('Gira a la izquierda')).toBeNull();
  fireEvent.press(s.getByLabelText('Flecha de guía desactivada'));
  await waitFor(() => s.getByText('Gira a la izquierda'));
  const flecha = s.getByText('↑');
  expect(flecha.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ transform: [{ rotate: '-90deg' }] })]));
  expect(s.getByLabelText(/Flecha: Gira a la izquierda, hacia Embarque Norte 1\. Faltan 12 metros/)).toBeTruthy();
  expect(auditarContraste(s, 'Flecha', '#F4F6FA')).toEqual([]);
  fireEvent.press(s.getByLabelText('Flecha de guía activada'));
  await waitFor(() => expect(s.queryByText('Gira a la izquierda')).toBeNull());
});
