import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Modal, ScrollView } from 'react-native';
import VisionService from '../../services/vision/VisionService';
import {
  DISTANCIAS_PRUEBA_M,
  candidatosLetrero,
  letreroSimulado,
  sinLetreroSimulado,
  obstaculoSimulado,
  caminoLibreSimulado,
  podotactilSimulado,
  personalSimulado,
} from '../../services/vision/CamaraSimulada';
import { HapticsService } from '../../services/haptics/HapticsService';
import { SPACING, BORDER_RADIUS, SHADOW } from '../../utils/constants';

/**
 * Cámara simulada (solo edición Calibración, FEATURES.camaraSimulada): para probar la
 * geolocalización interior y exterior SIN el Raspberry. Con la simulación activa la app
 * no busca el Pi y cada botón entrega un mensaje con el formato del Pi a la misma cadena
 * que usa la cámara real (PoliticaVision, FusionLetrero, confirmación del andén, registro).
 *
 *  🎥 Simular cámara  → activa / desactiva la simulación.
 *  👁 Simular         → elige qué "ve" la cámara: un letrero cercano (a 2, 4 o 6 m, como
 *                       la cámara del pecho mirando al frente), un obstáculo, el borde del
 *                       andén o personal de la ATU.
 *
 * @param {number} props.bottom                 distancia al borde inferior
 * @param {Array}  [props.puntos]               puntos de la zona de la guía
 * @param {{x,y,posicionFijada}|null} [props.posicion]  posición por pasos
 * @param {{id,nombre}|null} [props.objetivo]   embarque de destino (para `coincide`)
 */
const CamaraSimuladaPanel = ({ bottom, puntos = null, posicion = null, objetivo = null }) => {
  const [activa, setActiva] = useState(VisionService.simulada());
  const [abierto, setAbierto] = useState(false);
  const [distanciaM, setDistanciaM] = useState(DISTANCIAS_PRUEBA_M[1]);
  const [ultimo, setUltimo] = useState(null);

  useEffect(() => VisionService.alCambiarEstado(() => setActiva(VisionService.simulada())), []);

  const alternar = () => {
    HapticsService.light?.();
    if (VisionService.simulada()) VisionService.desactivarSimulacion();
    else VisionService.activarSimulacion();
    setActiva(VisionService.simulada());
  };

  const enviar = (m, etiqueta) => {
    const ok = VisionService.simular(m);
    if (ok) HapticsService.medium?.();
    setUltimo(ok ? etiqueta : 'La cámara simulada no está activa durante un viaje');
    setAbierto(false);
  };

  const letreros = abierto ? candidatosLetrero(puntos, posicion, 6) : [];

  return (
    <View style={[styles.col, { bottom }]} pointerEvents="box-none">
      <Pressable
        onPress={alternar}
        style={({ pressed }) => [styles.btn, activa ? styles.activa : styles.inactiva, pressed && styles.pressed]}
        accessibilityRole="switch"
        accessibilityState={{ checked: activa }}
        accessibilityLabel={`Cámara simulada ${activa ? 'activada' : 'desactivada'}`}
        accessibilityHint="Solo para pruebas. Prueba la guía sin el Raspberry."
      >
        <Text style={styles.txt}>{activa ? '🎥 Simulada: SÍ' : '🎥 Simular cámara'}</Text>
      </Pressable>
      {activa && (
        <Pressable
          onPress={() => setAbierto(true)}
          style={({ pressed }) => [styles.btn, styles.simular, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`Simular lo que ve la cámara.${ultimo ? ` Último: ${ultimo}.` : ''}`}
          accessibilityHint="Abre la lista de letreros y avisos simulados."
        >
          <Text style={styles.txt}>👁 Simular</Text>
        </Pressable>
      )}
      <Modal visible={abierto} transparent animationType="fade" onRequestClose={() => setAbierto(false)}>
        <View style={styles.fondo}>
          <View style={styles.hoja}>
            <Text style={styles.hojaTitulo} accessibilityRole="header">¿Qué ve la cámara?</Text>
            <View style={styles.fila}>
              {DISTANCIAS_PRUEBA_M.map((d) => (
                <Pressable
                  key={d}
                  onPress={() => setDistanciaM(d)}
                  style={[styles.chip, d === distanciaM && styles.chipActivo]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: d === distanciaM }}
                  accessibilityLabel={`Letrero a ${d} metros`}
                >
                  <Text style={[styles.chipTxt, d === distanciaM && styles.chipTxtActivo]}>{`${d} m`}</Text>
                </Pressable>
              ))}
            </View>
            <ScrollView>
              {letreros.length === 0 && (
                <Text style={styles.nota}>Sin puntos de la guía: empieza «Guíame al andén» para simular letreros.</Text>
              )}
              {letreros.map((p) => (
                <Pressable
                  key={p.id}
                  style={({ pressed }) => [styles.opcion, pressed && styles.pressed]}
                  onPress={() => enviar(letreroSimulado({ punto: p, distanciaM, objetivo }), `letrero ${p.nombre} a ${distanciaM} m`)}
                  accessibilityRole="button"
                  accessibilityLabel={`Letrero ${p.nombre} a ${distanciaM} metros`}
                >
                  <Text style={styles.opcionTxt}>{`🪧 ${p.nombre}`}</Text>
                  {Number.isFinite(p.d) && <Text style={styles.opcionSub}>{`la guía cree que está a ${Math.round(p.d)} m`}</Text>}
                </Pressable>
              ))}
              {[
                [sinLetreroSimulado(), 'No veo ningún letrero', 'ningún letrero'],
                [obstaculoSimulado('persona'), '🚶 Persona en el camino', 'obstáculo'],
                [caminoLibreSimulado(), '✅ Camino libre', 'camino libre'],
                [podotactilSimulado('libre'), '〰 Podotáctil: borde del andén', 'borde del andén'],
                [personalSimulado('frente'), '🦺 Personal ATU al frente', 'personal ATU'],
              ].map(([m, texto, etiqueta]) => (
                <Pressable
                  key={texto}
                  style={({ pressed }) => [styles.opcion, styles.aviso, pressed && styles.pressed]}
                  onPress={() => enviar(m, etiqueta)}
                  accessibilityRole="button"
                  accessibilityLabel={texto.replace(/^\S+\s/, '')}
                >
                  <Text style={styles.opcionTxt}>{texto}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <Pressable style={[styles.opcion, styles.cancelar]} onPress={() => setAbierto(false)} accessibilityRole="button" accessibilityLabel="Cerrar">
              <Text style={styles.opcionTxt}>Cerrar</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  col: { position: 'absolute', right: SPACING.lg, alignItems: 'flex-end', gap: SPACING.sm, zIndex: 10 },
  btn: {
    minWidth: 130,
    minHeight: 52,
    borderRadius: BORDER_RADIUS.lg,
    paddingHorizontal: SPACING.md,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOW.lg,
  },
  inactiva: { backgroundColor: '#4A4A5A' },
  activa: { backgroundColor: '#0B6E99' },
  simular: { backgroundColor: '#00668A' },
  txt: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 19 },
  fondo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: SPACING.md },
  hoja: { maxHeight: '88%', backgroundColor: '#FFFFFF', borderRadius: BORDER_RADIUS.lg, padding: SPACING.md, gap: SPACING.sm },
  hojaTitulo: { fontSize: 22, fontWeight: 'bold', color: '#111' },
  fila: { flexDirection: 'row', gap: SPACING.sm },
  chip: { minHeight: 48, minWidth: 64, borderRadius: BORDER_RADIUS.md, backgroundColor: '#EEF1F7', alignItems: 'center', justifyContent: 'center', paddingHorizontal: SPACING.sm },
  chipActivo: { backgroundColor: '#0B6E99' },
  chipTxt: { fontSize: 19, fontWeight: 'bold', color: '#111' },
  chipTxtActivo: { color: '#FFFFFF' },
  nota: { fontSize: 16, color: '#555', marginBottom: 6 },
  opcion: { minHeight: 52, paddingVertical: 8, paddingHorizontal: SPACING.sm, borderRadius: BORDER_RADIUS.md, backgroundColor: '#EEF1F7', marginBottom: 6, justifyContent: 'center' },
  aviso: { backgroundColor: '#E6F2F7' },
  opcionTxt: { fontSize: 19, fontWeight: 'bold', color: '#111' },
  opcionSub: { fontSize: 15, color: '#555' },
  cancelar: { backgroundColor: '#DDD' },
  pressed: { opacity: 0.7 },
});

export default CamaraSimuladaPanel;
