/**
 * Flecha de la guía interior (solo app de calibración). Un botón la enciende y apaga;
 * encendida, muestra una flecha grande que apunta hacia dónde ir respecto de hacia
 * dónde caminas ahora, con la frase («Gira a la derecha») y lo que falta.
 * Vibra corto cuando pasas de «girar» a «de frente», para saber que ya vas bien.
 * La lógica está en services/aura/flechaGuia.js.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { HapticsService } from '../../services/haptics/HapticsService';
import { calcularFlecha } from '../../services/aura/flechaGuia';
import { SPACING, BORDER_RADIUS, SHADOW } from '../../utils/constants';
import { nombreDicho } from '../../services/aura/FrasesPasillo';

/**
 * @param {object} props
 * @param {number} props.bottom    distancia del botón al borde inferior
 * @param {number} [props.arriba]  distancia del panel de la flecha al borde superior
 * @param {object} props.interior  estado.interior de AURA
 */
const FlechaGuia = ({ bottom, arriba = 110, interior }) => {
  const [activa, setActiva] = useState(false);
  const flecha = activa ? calcularFlecha(interior) : null;
  const deFrente = flecha ? Math.abs(flecha.giro) < 20 : null;
  const antes = useRef(null);

  useEffect(() => {
    if (deFrente === true && antes.current === false) HapticsService.light?.();
    antes.current = deFrente;
  }, [deFrente]);

  const alternar = () => {
    HapticsService.light?.();
    setActiva((a) => !a);
  };

  const etiqueta = flecha
    ? `${flecha.texto}${flecha.hacia ? `, hacia ${nombreDicho(flecha.hacia)}` : ''}${
        flecha.faltaM != null ? `. Faltan ${Math.round(flecha.faltaM)} metros` : ''}`
    : 'Esperando tu rumbo y la ruta';

  return (
    <>
      {activa && (
        <View style={[styles.panel, { top: arriba }]} accessible accessibilityLabel={`Flecha: ${etiqueta}`} accessibilityLiveRegion="polite">
          {flecha ? (
            <>
              <View style={[styles.circulo, deFrente && styles.circuloOk]}>
                <Text style={[styles.flecha, { transform: [{ rotate: `${Math.round(flecha.giro)}deg` }] }]}>↑</Text>
              </View>
              <Text style={styles.texto}>{flecha.texto}</Text>
              {flecha.hacia && <Text style={styles.sub} numberOfLines={1}>{`hacia ${nombreDicho(flecha.hacia)}`}</Text>}
              <Text style={styles.sub}>
                {`${flecha.faltaM != null ? `faltan ${Math.round(flecha.faltaM)} m · ` : ''}${Math.round(Math.abs(flecha.giro))}° · ${
                  flecha.fuente === 'campo' ? 'campo' : 'ruta'}`}
              </Text>
            </>
          ) : (
            <Text style={styles.sub}>Empieza «Guíame al andén» y camina unos pasos.</Text>
          )}
        </View>
      )}
      <View style={[styles.col, { bottom }]} pointerEvents="box-none">
      <Pressable
        onPress={alternar}
        style={({ pressed }) => [styles.btn, activa ? styles.btnActiva : styles.btnInactiva, pressed && styles.pressed]}
        accessibilityRole="switch"
        accessibilityState={{ checked: activa }}
        accessibilityLabel={`Flecha de guía ${activa ? 'activada' : 'desactivada'}`}
        accessibilityHint="Solo para pruebas. Muestra una flecha hacia dónde ir."
      >
        <Text style={styles.btnTxt}>{activa ? '🧭 Flecha: SÍ' : '🧭 Flecha'}</Text>
      </Pressable>
      </View>
    </>
  );
};

// Colores con contraste ≥ 7:1 (requisito ORIENTA).
const styles = StyleSheet.create({
  col: { position: 'absolute', left: SPACING.lg, alignItems: 'flex-start', gap: SPACING.sm, zIndex: 10 },
  btn: {
    minWidth: 130,
    minHeight: 52,
    borderRadius: BORDER_RADIUS.lg,
    paddingHorizontal: SPACING.md,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOW.lg,
  },
  btnInactiva: { backgroundColor: '#4A4A5A' },
  btnActiva: { backgroundColor: '#004499' },
  btnTxt: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 19 },
  panel: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 11,
    width: 220,
    backgroundColor: '#FFFFFF',
    borderRadius: BORDER_RADIUS.lg,
    padding: SPACING.sm,
    alignItems: 'center',
    gap: 4,
    borderWidth: 2,
    borderColor: '#004499',
    ...SHADOW.lg,
  },
  circulo: {
    width: 132,
    height: 132,
    borderRadius: 66,
    backgroundColor: '#004499',
    alignItems: 'center',
    justifyContent: 'center',
  },
  circuloOk: { backgroundColor: '#005A2B' },
  flecha: { fontSize: 96, lineHeight: 110, color: '#FFFFFF', fontWeight: 'bold' },
  texto: { fontSize: 20, fontWeight: 'bold', color: '#111111', textAlign: 'center' },
  sub: { fontSize: 18, color: '#444444', textAlign: 'center' },
  pressed: { opacity: 0.7 },
});

export default FlechaGuia;
