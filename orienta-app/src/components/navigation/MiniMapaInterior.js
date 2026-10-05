import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';

// Plano 2D de una zona AURA, dibujado solo con Views (sin librerías).
// Convención del algoritmo: x = este, y = norte (rumbo 0° = norte).
// En pantalla el norte queda arriba.

const MARGEN = 18;

const Segmento = ({ a, b, color, grosor = 3 }) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const largo = Math.hypot(dx, dy);
  if (largo < 0.5) return null;
  const ang = Math.atan2(dy, dx);
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: (a.x + b.x) / 2 - largo / 2,
        top: (a.y + b.y) / 2 - grosor / 2,
        width: largo,
        height: grosor,
        backgroundColor: color,
        transform: [{ rotate: `${ang}rad` }],
      }}
    />
  );
};

const COLOR_TIPO = { origen: '#1B7F3B', destino: '#0055BB' };

/**
 * @param puntos   [{id, nombre, tipo, x, y}] de la zona
 * @param ruta     puntos de la ruta activa (en orden) o null
 * @param rastro   [{x, y}] posiciones recientes
 * @param actual   {x, y, rumbo} posición actual o null
 * @param destinoId / origenId para resaltarlos
 */
const MiniMapaInterior = ({ puntos = [], ruta = null, rastro = [], actual = null, origenId, destinoId, ancho, alto = 280 }) => {
  const escala = useMemo(() => {
    const todos = [...puntos, ...(ruta ?? []), ...rastro, ...(actual ? [actual] : [])].filter(
      (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)
    );
    if (!todos.length) return null;
    let minX = Math.min(...todos.map((p) => p.x));
    let maxX = Math.max(...todos.map((p) => p.x));
    let minY = Math.min(...todos.map((p) => p.y));
    let maxY = Math.max(...todos.map((p) => p.y));
    // Mínimo 10 m de lado para que no se deforme con pocos puntos.
    if (maxX - minX < 10) { const c = (maxX + minX) / 2; minX = c - 5; maxX = c + 5; }
    if (maxY - minY < 10) { const c = (maxY + minY) / 2; minY = c - 5; maxY = c + 5; }
    const s = Math.min((ancho - 2 * MARGEN) / (maxX - minX), (alto - 2 * MARGEN) / (maxY - minY));
    // Centrar
    const offX = (ancho - s * (maxX - minX)) / 2;
    const offY = (alto - s * (maxY - minY)) / 2;
    return { s, minX, maxY, offX, offY };
  }, [puntos, ruta, rastro, actual, ancho, alto]);

  if (!escala) {
    return (
      <View style={[styles.caja, { width: ancho, height: alto }]}>
        <Text style={styles.vacio}>Elige una estación con mapa</Text>
      </View>
    );
  }

  const aPantalla = (p) => ({
    x: escala.offX + (p.x - escala.minX) * escala.s,
    y: escala.offY + (escala.maxY - p.y) * escala.s,
  });

  // Barra de escala: 5 o 10 m.
  const metrosBarra = escala.s * 10 > ancho / 3 ? 5 : 10;

  return (
    <View
      style={[styles.caja, { width: ancho, height: alto }]}
      accessible
      accessibilityLabel={
        actual
          ? `Plano de la zona. Estás en x ${actual.x.toFixed(1)}, y ${actual.y.toFixed(1)} metros.`
          : 'Plano de la zona. Posición todavía no fijada.'
      }
    >
      {/* Ruta */}
      {ruta?.slice(1).map((p, i) => (
        <Segmento key={`r${i}`} a={aPantalla(ruta[i])} b={aPantalla(p)} color="rgba(0,85,187,0.45)" grosor={6} />
      ))}

      {/* Rastro */}
      {rastro.map((p, i) => {
        const q = aPantalla(p);
        return <View key={`t${i}`} style={[styles.rastro, { left: q.x - 2, top: q.y - 2, opacity: 0.25 + (0.6 * i) / rastro.length }]} />;
      })}

      {/* Puntos del mapa */}
      {puntos.map((p) => {
        const q = aPantalla(p);
        const resaltado = p.id === destinoId || p.id === origenId;
        return (
          <View key={p.id} pointerEvents="none" style={{ position: 'absolute', left: q.x - 7, top: q.y - 7 }}>
            <View
              style={[
                styles.punto,
                { backgroundColor: COLOR_TIPO[p.tipo] ?? '#777' },
                resaltado && styles.puntoResaltado,
              ]}
            />
            <Text style={styles.etiqueta} numberOfLines={1}>
              {(p.nombre ?? '').replace(/^Embarque\s*/i, '').slice(0, 14)}
            </Text>
          </View>
        );
      })}

      {/* Posición actual con flecha de rumbo */}
      {actual && (() => {
        const q = aPantalla(actual);
        return (
          <View pointerEvents="none" style={[styles.yo, { left: q.x - 14, top: q.y - 14, transform: [{ rotate: `${actual.rumbo ?? 0}deg` }] }]}>
            <Text style={styles.flecha}>▲</Text>
          </View>
        );
      })()}

      {/* Escala y norte */}
      <View style={styles.escala}>
        <View style={{ width: metrosBarra * escala.s, height: 3, backgroundColor: '#333' }} />
        <Text style={styles.escalaTxt}>{metrosBarra} m</Text>
      </View>
      <Text style={styles.norte}>N ↑</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  caja: { backgroundColor: '#F2F4F7', borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#CCC' },
  vacio: { margin: 16, fontSize: 18, color: '#666' },
  punto: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: '#FFF' },
  puntoResaltado: { width: 18, height: 18, borderRadius: 9, marginLeft: -2, marginTop: -2, borderColor: '#FFB000', borderWidth: 3 },
  etiqueta: { position: 'absolute', left: 16, top: -2, fontSize: 11, color: '#333', width: 90 },
  rastro: { position: 'absolute', width: 4, height: 4, borderRadius: 2, backgroundColor: '#B3261E' },
  yo: { position: 'absolute', width: 28, height: 28, borderRadius: 14, backgroundColor: '#B3261E', alignItems: 'center', justifyContent: 'center' },
  flecha: { color: '#FFF', fontSize: 14, fontWeight: 'bold', marginTop: -2 },
  escala: { position: 'absolute', left: 10, bottom: 8, alignItems: 'flex-start' },
  escalaTxt: { fontSize: 12, color: '#333' },
  norte: { position: 'absolute', right: 10, top: 6, fontSize: 14, fontWeight: 'bold', color: '#333' },
});

export default MiniMapaInterior;
