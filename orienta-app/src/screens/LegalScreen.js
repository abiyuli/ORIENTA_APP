/**
 * Política de privacidad y términos de servicio.
 *  - Primera vez (o nueva versión): hay que aceptarlos para seguir. Después va al
 *    tutorial (si no se vio) o a Inicio.
 *  - Desde Inicio → "Privacidad y términos" (params.soloLectura): solo lectura, con Volver.
 * Accesible: resumen corto leído en voz, textos ≥ 20 dp, botones grandes, contraste ≥ 7:1.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AccessibleButton from '../components/common/AccessibleButton';
import { StorageService } from '../services/storage/StorageService';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import { HapticsService } from '../services/haptics/HapticsService';
import { COLORS, SPACING, TYPOGRAPHY } from '../utils/constants';
import { LEGAL_KEY, LEGAL_VERSION, RESUMEN, RESUMEN_VOZ, POLITICA, TERMINOS } from '../data/legal';

const ONBOARDING_KEY = '@orienta:onboarding_done';

/** true si ya se aceptó la versión vigente. */
export const legalAceptado = async () => {
  const v = await StorageService.get(LEGAL_KEY);
  return v?.version === LEGAL_VERSION;
};

const Secciones = ({ secciones, colores }) =>
  secciones.map((s) => (
    <View key={s.titulo} style={styles.seccion}>
      <Text style={[styles.subtitulo, { color: colores.texto }]} accessibilityRole="header">{s.titulo}</Text>
      {s.parrafos.map((p, i) => (
        <Text key={i} style={[styles.parrafo, { color: colores.texto }]}>{p}</Text>
      ))}
    </View>
  ));

const LegalScreen = ({ navigation, route }) => {
  const isDark = useColorScheme() === 'dark';
  const soloLectura = !!route?.params?.soloLectura;
  const [abierto, setAbierto] = useState(null); // null | 'politica' | 'terminos'
  const [rechazo, setRechazo] = useState(false);
  const colores = {
    fondo: isDark ? COLORS.backgroundDark : COLORS.background,
    texto: isDark ? COLORS.textDark : COLORS.text,
    sub: isDark ? COLORS.textSecondaryDark : COLORS.textSecondary,
    aviso: isDark ? COLORS.textDark : COLORS.error,
  };

  useEffect(() => {
    if (!soloLectura) AudioFeedbackService.anunciar(RESUMEN_VOZ);
  }, [soloLectura]);

  const aceptar = useCallback(async () => {
    await HapticsService.medium();
    await StorageService.set(LEGAL_KEY, { version: LEGAL_VERSION, fecha: new Date().toISOString() });
    const tutorialVisto = await StorageService.get(ONBOARDING_KEY);
    navigation.reset({ index: 0, routes: [{ name: tutorialVisto ? 'Home' : 'Onboarding' }] });
  }, [navigation]);

  const noAcepto = useCallback(() => {
    setRechazo(true);
    AudioFeedbackService.anunciar(
      'Para usar ORIENTA necesitas aceptar la política de privacidad y los términos. Puedes leerlos completos antes de decidir, o cerrar la app.',
    );
  }, []);

  const alternar = (cual) => setAbierto((a) => (a === cual ? null : cual));

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colores.fondo }]}>
      <ScrollView contentContainerStyle={styles.contenido}>
        <Text style={[styles.titulo, { color: colores.texto }]} accessibilityRole="header">
          {soloLectura ? 'Privacidad y términos' : 'Antes de empezar'}
        </Text>

        <View style={styles.seccion}>
          {RESUMEN.map((r, i) => (
            <Text key={i} style={[styles.parrafo, { color: colores.texto }]}>• {r}</Text>
          ))}
        </View>

        <AccessibleButton
          label="Escuchar el resumen"
          hint="Lee en voz alta el resumen de la política y los términos"
          onPress={() => AudioFeedbackService.anunciar(RESUMEN_VOZ)}
          variant="secondary"
          style={styles.boton}
        />
        <AccessibleButton
          label={abierto === 'politica' ? 'Ocultar la política de privacidad' : 'Leer la política de privacidad'}
          hint="Muestra el texto completo debajo de este botón"
          onPress={() => alternar('politica')}
          variant="secondary"
          style={styles.boton}
        />
        {abierto === 'politica' && <Secciones secciones={POLITICA()} colores={colores} />}
        <AccessibleButton
          label={abierto === 'terminos' ? 'Ocultar los términos de servicio' : 'Leer los términos de servicio'}
          hint="Muestra el texto completo debajo de este botón"
          onPress={() => alternar('terminos')}
          variant="secondary"
          style={styles.boton}
        />
        {abierto === 'terminos' && <Secciones secciones={TERMINOS()} colores={colores} />}

        {rechazo && (
          <Text style={[styles.parrafo, styles.aviso, { color: colores.aviso }]} accessibilityLiveRegion="polite">
            Para usar ORIENTA necesitas aceptar la política de privacidad y los términos. Puedes leerlos completos antes de decidir.
          </Text>
        )}

        {soloLectura ? (
          <AccessibleButton label="Volver" hint="Regresa a Inicio" onPress={() => navigation.goBack()} variant="primary" style={styles.boton} />
        ) : (
          <>
            <AccessibleButton
              label="Acepto y continuar"
              hint="Aceptas la política de privacidad y los términos de servicio"
              onPress={aceptar}
              variant="primary"
              style={styles.boton}
            />
            <AccessibleButton label="No acepto" hint="No podrás usar la app" onPress={noAcepto} variant="secondary" style={styles.boton} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  contenido: { padding: SPACING.lg, gap: SPACING.sm, paddingBottom: SPACING.xl },
  titulo: { ...TYPOGRAPHY.stationName, marginBottom: SPACING.sm },
  seccion: { gap: SPACING.xs, marginVertical: SPACING.xs },
  subtitulo: { ...TYPOGRAPHY.body, fontWeight: 'bold', marginTop: SPACING.sm },
  parrafo: { ...TYPOGRAPHY.small },
  aviso: { fontWeight: 'bold' },
  boton: { marginTop: SPACING.xs },
});

export default LegalScreen;
