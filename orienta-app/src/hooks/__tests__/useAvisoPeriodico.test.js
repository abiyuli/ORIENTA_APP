import { renderHook, waitFor } from '@testing-library/react-native';
import { useAvisoPeriodico } from '../useAvisoPeriodico';
import { AudioFeedbackService } from '../../services/audio/AudioFeedbackService';

const ruta = {
  centroId: 'c', zonaId: 'z', destino: { id: 'd', nombre: 'Embarque Norte 2 (Línea B)' }, distanciaTotalM: 20,
  indicaciones: [{ orden: 0, tipo: 'INICIO', distanciaM: 20, texto: 'x' }, { orden: 1, tipo: 'LLEGADA', distanciaM: 0, texto: 'y' }],
};
const estado = (y) => ({ interior: {
  navegando: true, llegada: false, zonaId: 'z', confianza: 'EN_RUTA', restanteM: 40, ruta,
  inercial: { x: 0, y, nivel: 0 }, puntoCercano: { id: 's1', nombre: 'Salida Sur 1', distanciaM: 1 },
} });

test('cada 15 m recalcula desde aquí y dice dónde estás y hacia dónde seguir', async () => {
  const habla = jest.spyOn(AudioFeedbackService, 'speak').mockImplementation(() => {});
  const recalcularDesdeAqui = jest.fn(async () => ({ ok: true, ruta }));
  const { rerender } = renderHook(({ aura }) => useAvisoPeriodico(aura), { initialProps: { aura: { estado: estado(0), recalcularDesdeAqui } } });
  for (let y = 1; y <= 16; y += 1) rerender({ aura: { estado: estado(y), recalcularDesdeAqui } });
  await waitFor(() => expect(habla).toHaveBeenCalled());
  expect(recalcularDesdeAqui).toHaveBeenCalledTimes(1);
  expect(recalcularDesdeAqui).toHaveBeenCalledWith({ centroId: 'c', zonaId: 'z', destinoId: 'd' });
  expect(habla.mock.calls[0][0]).toMatch(/^Estás frente a Salida Sur 1\. Camina de frente por el pasillo central\. Tu embarque, Embarque Norte 2, está a unos 20 metros/);
  habla.mockRestore();
});
