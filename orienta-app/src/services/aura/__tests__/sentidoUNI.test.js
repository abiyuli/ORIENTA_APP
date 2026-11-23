import { sugerirRutas, ESTACIONES, estacionPorNombre } from '../../routing/RoutePlanner';
import { planAnden } from '../auraEstaciones';
import mapa from '../../../data/aura/aura_mapas.json';

// Opciones como las da AURA: centros → zonas → puntos.
const opciones = { centros: mapa.centros.map((c) => ({ ...c, zonas: c.zonas.map((z) => ({ id: z.id, nombre: z.nombre, puntos: z.puntos })) })) };
const UNI = estacionPorNombre('UNI');
const fecha = new Date('2026-11-11T08:00:00-05:00'); // miércoles en hora punta

test('desde la UNI: hacia el sur → Embarque Sur; hacia el norte → Embarque Norte', () => {
  const filas = [];
  for (const dest of ESTACIONES) {
    if (dest.id === UNI.id) continue;
    for (const r of sugerirRutas(UNI.id, dest.id, { fecha, maximo: 3 })) {
      const plan = planAnden(opciones, UNI, r.sentido, r);
      if (!plan) continue;
      const esperado = dest.lat < UNI.lat ? 'sur' : 'norte';
      const elegido = /norte/i.test(plan.anden.nombre) ? 'norte' : /sur/i.test(plan.anden.nombre) ? 'sur' : '?';
      // Directa: el sentido se ve en el mapa (destino más al sur → embarque sur). Con transbordo
      // manda el PRIMER tramo (el bus que se toma en la UNI).
      const segunSentido = r.sentido === 'Sur a Norte' ? 'norte' : 'sur';
      const ok = elegido === segunSentido && (r.name.includes('+') || esperado === elegido);
      filas.push({ dest: dest.name, ruta: r.name, sentido: r.sentido, anden: plan.anden.nombre, ok });
    }
  }
  const malas = filas.filter((f) => !f.ok);
  if (malas.length) console.log(malas.slice(0, 20));
  expect(filas.length).toBeGreaterThan(10);
  expect(malas).toEqual([]);
});
