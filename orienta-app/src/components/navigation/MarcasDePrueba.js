import React, { useState, useRef, useEffect } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import RegistroCampo from '../../services/registro/RegistroCampo';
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
 * No hablan (para no tapar los avisos); solo vibran y muestran un contador.
 */
const MarcasDePrueba = ({ bottom, contexto }) => {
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
  parada: { backgroundColor: '#1B7F3B' },
  falla: { backgroundColor: '#B3261E' },
  pressed: { opacity: 0.7 },
  txt: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 19 },
});

export default MarcasDePrueba;
