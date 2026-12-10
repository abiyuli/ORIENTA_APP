import React, { useState, useRef, useEffect } from 'react';
import { View, Text, Pressable, StyleSheet, Modal, FlatList } from 'react-native';
import RegistroCampo from '../../services/registro/RegistroCampo';
import RegistroSensores from '../../services/registro/RegistroSensores';
import { HapticsService } from '../../services/haptics/HapticsService';
import { SPACING, BORDER_RADIUS, SHADOW } from '../../utils/constants';

/**
 * Botones para las pruebas de campo (solo con FEATURES.registroCampo).
 *
 *  📍 Parada  → tócalo cuando el bus se DETIENE en una parada (o cuando
 *               llegas a un punto real: torniquete, andén…). Es la "verdad"
 *               contra la que se comparan los avisos de la app.
 *  ⚠ Falla   → tócalo apenas notes algo raro (aviso tarde, equivocado,
 *               indicación que no corresponde). Luego se revisa ese momento.
 *
 *  🚪 Puerta → (solo mientras se graba el registro de sensores, guía interior) eliges la
 *               puerta o punto donde está la persona DE VERDAD. Sirve para medir en la
 *               PC el error de la guía en ese momento (ReproductorRegistroTest).
 *
 * No hablan (para no tapar los avisos); solo vibran y muestran un contador.
 *
 * @param {object} [props.puerta]  { puntos, posicion } de la zona de la guía; sin esto no hay 🚪
 */
const distancia = (a, b) => (a && b && Number.isFinite(a.x) && Number.isFinite(b.x) ? Math.hypot(a.x - b.x, a.y - b.y) : Infinity);

const MarcasDePrueba = ({ bottom, contexto, puerta = null }) => {
  const [grabando, setGrabando] = useState(RegistroSensores.grabando);
  const [elegir, setElegir] = useState(false);
  const [marcasPuerta, setMarcasPuerta] = useState(0);
  useEffect(() => RegistroSensores.suscribir(() => setGrabando(RegistroSensores.grabando)), []);
  const opcionesPuerta = elegir && puerta?.puntos
    ? puerta.puntos
      .filter((p) => p && p.id && !p.interno)
      .map((p) => ({ ...p, d: distancia(p, puerta.posicion) }))
      // Primero las puertas (destinos y entradas), y entre ellas las más cercanas a la estimación.
      .sort((a, b) => (a.tipo === 'destino' || a.tipo === 'origen' ? 0 : 1) - (b.tipo === 'destino' || b.tipo === 'origen' ? 0 : 1) || a.d - b.d)
    : [];
  const marcarPuerta = async (p) => {
    setElegir(false);
    const ok = await RegistroSensores.marcarPuerta(p.id, p.nombre ?? '');
    if (ok) {
      HapticsService.medium?.();
      setMarcasPuerta((n) => n + 1);
    }
  };

  const [conteo, setConteo] = useState({ parada: 0, falla: 0 });
  const [ultimo, setUltimo] = useState(null);
  const ctxRef = useRef(contexto);
  useEffect(() => { ctxRef.current = contexto; }, [contexto]);

  const marcar = (tipo) => {
    HapticsService.medium?.();
    RegistroCampo.marca(tipo === 'parada' ? 'bus_en_parada' : 'algo_fallo', ctxRef.current ?? {});
    setConteo((c) => ({ ...c, [tipo]: c[tipo] + 1 }));
    setUltimo(tipo);
    setTimeout(() => setUltimo(null), 1500);
  };

  return (
    <View style={[styles.col, { bottom }]} pointerEvents="box-none">
      <Pressable
        onPress={() => marcar('parada')}
        style={({ pressed }) => [styles.btn, styles.parada, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`Marcar: el bus está en una parada. ${conteo.parada} marcas.`}
        accessibilityHint="Solo para pruebas. Guarda este momento en el registro."
      >
        <Text style={styles.txt}>{ultimo === 'parada' ? '✓ Marcado' : `📍 Parada ${conteo.parada || ''}`}</Text>
      </Pressable>
      <Pressable
        onPress={() => marcar('falla')}
        style={({ pressed }) => [styles.btn, styles.falla, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`Marcar: algo falló. ${conteo.falla} marcas.`}
        accessibilityHint="Solo para pruebas. Guarda este momento para revisarlo después."
      >
        <Text style={styles.txt}>{ultimo === 'falla' ? '✓ Marcado' : `⚠ Falla ${conteo.falla || ''}`}</Text>
      </Pressable>
      {grabando && puerta?.puntos?.length > 0 && (
        <Pressable
          onPress={() => setElegir(true)}
          style={({ pressed }) => [styles.btn, styles.puerta, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`Marcar puerta real. ${marcasPuerta} marcas.`}
          accessibilityHint="Solo para pruebas. Elige el punto donde está la persona ahora."
        >
          <Text style={styles.txt}>{`🚪 Puerta ${marcasPuerta || ''}`}</Text>
        </Pressable>
      )}
      <Modal visible={elegir} transparent animationType="fade" onRequestClose={() => setElegir(false)}>
        <View style={styles.fondo}>
          <View style={styles.hoja}>
            <Text style={styles.hojaTitulo} accessibilityRole="header">¿Dónde está la persona ahora?</Text>
            <FlatList
              data={opcionesPuerta}
              keyExtractor={(p) => p.id}
              renderItem={({ item }) => (
                <Pressable style={({ pressed }) => [styles.opcion, pressed && styles.pressed]} onPress={() => marcarPuerta(item)} accessibilityRole="button" accessibilityLabel={item.nombre ?? item.id}>
                  <Text style={styles.opcionTxt}>{item.nombre ?? item.id}</Text>
                  {Number.isFinite(item.d) && <Text style={styles.opcionSub}>{`la guía cree que a ${Math.round(item.d)} m`}</Text>}
                </Pressable>
              )}
            />
            <Pressable style={[styles.opcion, styles.cancelar]} onPress={() => setElegir(false)} accessibilityRole="button">
              <Text style={styles.opcionTxt}>Cancelar</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  col: {
    position: 'absolute',
    left: SPACING.md,
    gap: SPACING.sm,
    zIndex: 10,
  },
  btn: {
    minWidth: 130,
    minHeight: 52,
    borderRadius: BORDER_RADIUS.lg,
    paddingHorizontal: SPACING.md,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOW.lg,
  },
  parada: { backgroundColor: '#005A2B' }, // blanco 8,4:1 (antes 5,1:1)
  falla: { backgroundColor: '#9A0000' },  // blanco 8,8:1 (antes 6,5:1)
  puerta: { backgroundColor: '#5B3FA8' },
  fondo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: SPACING.md },
  hoja: { maxHeight: '85%', backgroundColor: '#FFFFFF', borderRadius: BORDER_RADIUS.lg, padding: SPACING.md, gap: SPACING.sm },
  hojaTitulo: { fontSize: 22, fontWeight: 'bold', color: '#111' },
  opcion: { minHeight: 52, paddingVertical: 8, paddingHorizontal: SPACING.sm, borderRadius: BORDER_RADIUS.md, backgroundColor: '#EEF1F7', marginBottom: 6, justifyContent: 'center' },
  opcionTxt: { fontSize: 19, fontWeight: 'bold', color: '#111' },
  opcionSub: { fontSize: 15, color: '#555' },
  cancelar: { backgroundColor: '#DDD' },
  pressed: { opacity: 0.7 },
  txt: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 19 },
});

export default MarcasDePrueba;
