import { AuraServiceMock } from '../AuraServiceMock';
import AuraService from '../AuraService';
import reducer, { setAuraEstado, setRespuestaRuta, setAuraListo } from '../../../redux/slices/auraSlice';

describe('AuraService (sin módulo nativo)', () => {
  it('usa el mock cuando no hay módulo nativo', () => {
    expect(AuraService.esNativo).toBe(false);
  });
});

describe('AuraServiceMock', () => {
  it('ofrece centros → zonas → puntos', async () => {
    const s = new AuraServiceMock();
    await s.inicializar();
    const o = await s.opciones();
    expect(o.centros.length).toBeGreaterThan(0);
    const conMapa = o.centros.find((c) => c.zonas.length > 0);
    expect(conMapa.zonas[0].puntos.length).toBeGreaterThan(0);
  });

  it('calcula ruta y emite estado y eventos hasta la llegada', async () => {
    jest.useFakeTimers();
    const s = new AuraServiceMock({ intervaloEventosMs: 10 });
    const estados = [];
    const eventos = [];
    s.suscribirEstado((e) => estados.push(e));
    s.suscribirEventos((e) => eventos.push(e));
    const r = await s.solicitarRuta({ centroId: 'ct_uni', zonaId: 'zn_ingreso', origenId: 'pt_entrada', destinoId: 'pt_anden_n' });
    expect(r.ok).toBe(true);
    expect(r.ruta.puntos.length).toBeGreaterThan(1);
    jest.advanceTimersByTime(1000);
    expect(estados.some((e) => e.modo === 'INTERIOR')).toBe(true);
    expect(eventos[0].evento).toBe('ruta_iniciada');
    expect(eventos[eventos.length - 1].evento).toBe('llegada');
    expect(estados[estados.length - 1].interior.llegada).toBe(true);
    jest.useRealTimers();
  });

  it('rechaza solicitud sin destino', async () => {
    const r = await new AuraServiceMock().solicitarRuta({ centroId: 'x', zonaId: 'y' });
    expect(r.ok).toBe(false);
  });
});

describe('auraSlice', () => {
  it('guarda estado, modo y errores de ruta', () => {
    let s = reducer(undefined, setAuraListo({ esNativo: false, permisosOk: true, mapaCargado: true, opciones: { centros: [] } }));
    expect(s.inicializado).toBe(true);
    s = reducer(s, setAuraEstado({ modo: 'EXTERIOR' }));
    expect(s.modo).toBe('EXTERIOR');
    s = reducer(s, setRespuestaRuta({ ok: false, motivo: 'SIN_CAMINO', detalle: 'No hay camino' }));
    expect(s.error).toBe('No hay camino');
  });
});
