// AuraService con un módulo mockNativo falso: el GPS se enciende con la primera
// suscripción y se apaga con la última.
const mockOyentes = new Set();
const mockNativo = {
  iniciarUbicacionContinua: jest.fn(async () => true),
  detenerUbicacionContinua: jest.fn(async () => {}),
  mantenerEnSegundoPlano: jest.fn(async () => true),
  liberarSegundoPlano: jest.fn(async () => {}),
  addListener: jest.fn((evento, cb) => { const o = { evento, cb }; mockOyentes.add(o); return { remove: () => mockOyentes.delete(o) }; }),
};
jest.mock('../../../../modules/aura-nativo', () => mockNativo);
const emitir = (loc) => mockOyentes.forEach((o) => o.evento === 'onUbicacion' && o.cb(loc));

// require (no import): el import se ejecutaría antes de definir mockNativo.
const AuraService = require('../AuraService').default;

test('cuenta suscriptores: un solo GPS para varias pantallas', async () => {
  expect(AuraService.esNativo).toBe(true);
  expect(AuraService.tieneGpsNativo).toBe(true);
  const a = jest.fn();
  const b = jest.fn();
  const sa = AuraService.suscribirUbicacion(a);
  const sb = AuraService.suscribirUbicacion(b);
  expect(await sa.inicio).toBe(true);
  expect(mockNativo.iniciarUbicacionContinua).toHaveBeenCalledTimes(1);
  expect(mockNativo.iniciarUbicacionContinua).toHaveBeenCalledWith(1000);
  emitir({ latitude: -12, longitude: -77 });
  expect(a).toHaveBeenCalledTimes(1);
  expect(b).toHaveBeenCalledTimes(1);
  sa.quitar();
  sa.quitar(); // doble quitar no descuenta dos veces
  expect(mockNativo.detenerUbicacionContinua).not.toHaveBeenCalled();
  sb.quitar();
  expect(mockNativo.detenerUbicacionContinua).toHaveBeenCalledTimes(1);
  // Volver a suscribirse lo enciende otra vez.
  const sc = AuraService.suscribirUbicacion(jest.fn());
  expect(mockNativo.iniciarUbicacionContinua).toHaveBeenCalledTimes(2);
  sc.quitar();
});

test('segundo plano llama al servicio nativo', async () => {
  expect(await AuraService.mantenerEnSegundoPlano('Hacia UNI')).toBe(true);
  expect(mockNativo.mantenerEnSegundoPlano).toHaveBeenCalledWith('Hacia UNI');
  await AuraService.liberarSegundoPlano();
  expect(mockNativo.liberarSegundoPlano).toHaveBeenCalled();
});
