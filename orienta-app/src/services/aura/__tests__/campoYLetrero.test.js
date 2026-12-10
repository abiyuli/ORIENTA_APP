// Integración del paquete de Gian (22/11/2026): distancia al letrero por `tam`, campos de la
// guía por campo en el estado, frase del desvío y anchos en el mapa de la UNI.
import { distanciaPorTam, distanciaLetreroM, DISTANCIA_POR_DEFECTO_M } from '../../vision/distanciaLetrero';
import { estadoConCampos, confianzaDe, CONFIANZA } from '../estadoConCampos';
import { fraseEvento } from '../FrasesPasillo';
import mapa from '../../../data/aura/aura_mapas.json';

describe('distancia al letrero por su ancho en la imagen (tam)', () => {
  test('más grande = más cerca, dentro de [1, 8] m', () => {
    const d18 = distanciaPorTam(0.18);
    const d30 = distanciaPorTam(0.3);
    expect(d18).toBeGreaterThan(d30);
    expect(d18).toBeCloseTo(3.42, 1);
    expect(d30).toBeCloseTo(2.05, 1);
    expect(distanciaPorTam(0.95)).toBe(1);
    expect(distanciaPorTam(0.01)).toBe(8);
  });
  test('sin tam válido: la distancia por defecto de la librería', () => {
    for (const t of [null, undefined, 0, -1, NaN, '0.3']) expect(distanciaLetreroM(t)).toBe(DISTANCIA_POR_DEFECTO_M);
  });
});

describe('estado con los campos de la guía por campo', () => {
  test('librería vieja: valores por defecto, sin tocar lo demás', () => {
    const e = estadoConCampos({ modo: 'INTERIOR', interior: { navegando: true, restanteM: 12 } });
    expect(e.interior).toMatchObject({ navegando: true, restanteM: 12, confianza: 'EN_RUTA', campoActivo: false, rumboSugerido: null });
    expect(confianzaDe(e)).toBe(CONFIANZA.EN_RUTA);
  });
  test('librería nueva: se respeta la confianza', () => {
    const e = estadoConCampos({ interior: { confianza: 'DUDOSO', campoActivo: true, perdidaProgresoM: 1.2 } });
    expect(confianzaDe(e)).toBe('DUDOSO');
    expect(e.interior.perdidaProgresoM).toBe(1.2);
  });
  test('sin interior (en la calle): queda null', () => {
    expect(estadoConCampos({ modo: 'EXTERIOR', interior: null }).interior).toBeNull();
  });
});

test('desvío: la frase del núcleo, sin cardinales', () => {
  expect(fraseEvento({ evento: 'desvio', texto: 'Te alejaste del camino. Gira a la derecha.' })).toBe('Te alejaste del camino. Gira a la derecha.');
  expect(fraseEvento({ evento: 'desvio', texto: '' })).toBeNull();
});

test('mapa: UNI y Central llevan los anchos medidos con wincha (10/12/2026)', () => {
  const zona = (nombre) => mapa.centros.find((c) => c.nombre === nombre).zonas[0];
  const anchosUni = new Set(zona('Estación UNI').conexiones.map((c) => c.ancho));
  // 4,25 m andén (puertas a reja), 3,69 m los 2 tramos sin techo, 1,5 m ramas a las puertas.
  expect([...anchosUni].sort((a, b) => a - b)).toEqual([1.5, 3.69, 4.25]);
  const central = mapa.centros.find((c) => /central/i.test(c.nombre));
  const anchosCentral = new Set(central.zonas[0].conexiones.map((c) => c.ancho));
  // 4,38 m andén norte (y provisional en curvas y pasillo que une), 4,5 m andén sur, 5,8 m salidas.
  expect([...anchosCentral].sort((a, b) => a - b)).toEqual([4.38, 4.5, 5.8]);
});
