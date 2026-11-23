import React, { useState, useCallback, useEffect } from 'react';
import { View, Text, FlatList, Pressable, StyleSheet, Alert, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import RegistroCampo from '../services/registro/RegistroCampo';
import RegistroSensores from '../services/registro/RegistroSensores';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import AccessibleButton from '../components/common/AccessibleButton';
import { COLORS, SPACING, BORDER_RADIUS } from '../utils/constants';

const tamaño = (b) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

// "orienta_2026-10-05_14-32-10.jsonl" → "5/10 14:32"
const fechaDeNombre = (n) => {
  const m = n.match(/(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})/);
  return m ? `${Number(m[3])}/${Number(m[2])} ${m[4]}:${m[5]}` : n;
};

/** Cuenta lo que hay en un registro, para revisar en el momento que grabó bien. */
const resumir = (texto) => {
  const c = {};
  let t0 = null;
  let t1 = null;
  const precisiones = [];
  for (const linea of texto.split('\n')) {
    if (!linea) continue;
    try {
      const e = JSON.parse(linea);
      c[e.tipo] = (c[e.tipo] ?? 0) + 1;
      t0 = t0 ?? e.t;
      t1 = e.t;
      if (e.tipo === 'gps' && typeof e.prec === 'number') precisiones.push(e.prec);
    } catch { /* línea cortada */ }
  }
  precisiones.sort((a, b) => a - b);
  const mediana = precisiones.length ? precisiones[Math.floor(precisiones.length / 2)] : null;
  const min = t0 && t1 ? Math.round((t1 - t0) / 60000) : 0;
  return [
    `Duración: ${min} min`,
    `Lecturas GPS: ${c.gps ?? 0}${mediana != null ? ` (precisión típica ${Math.round(mediana)} m)` : ''}`,
    `Viajes iniciados: ${c.nav_inicio ?? 0}`,
    `Cambios de parada: ${c.nav_parada ?? 0}`,
    `Frases dichas: ${c.voz ?? 0}`,
    `Guía interior: ${c.aura_estado ?? 0} s de datos, ${c.aura_evento ?? 0} avisos`,
    `Marcas: ${c.marca ?? 0}`,
    `Errores: ${c.error ?? 0}`,
  ].join('\n');
};

const RegistrosScreen = ({ navigation }) => {
  const isDark = useColorScheme() === 'dark';
  const [lista, setLista] = useState([]);
  const [eventos, setEventos] = useState(0);
  const [ocupado, setOcupado] = useState(false);

  const [sensores, setSensores] = useState([]);
  const recargar = useCallback(() => {
    setLista(RegistroCampo.listar());
    setSensores(RegistroSensores.listar());
  }, []);
  useFocusEffect(recargar);

  useEffect(() => RegistroCampo.suscribir(() => setEventos((n) => n + 1)), []);

  const exportar = async (nombres) => {
    if (!nombres.length) return;
    setOcupado(true);
    try {
      const n = await RegistroCampo.exportar(nombres);
      if (n) {
        AudioFeedbackService.speak(`${n} ${n === 1 ? 'registro guardado' : 'registros guardados'}.`);
        Alert.alert('Listo', `${n} archivo(s) guardado(s) en la carpeta que elegiste. Desde la app Archivos puedes enviarlos por WhatsApp o Drive.`);
      }
    } catch (e) {
      Alert.alert('No se pudo guardar', String(e?.message ?? e));
    } finally {
      setOcupado(false);
    }
  };

  const verResumen = async (item) => {
    try {
      const texto = await RegistroCampo.leer(item.nombre);
      Alert.alert(fechaDeNombre(item.nombre), resumir(texto));
    } catch (e) {
      Alert.alert('No se pudo leer', String(e?.message ?? e));
    }
  };

  const borrar = (item) => {
    Alert.alert('Borrar registro', `¿Borrar ${fechaDeNombre(item.nombre)}?`, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Borrar', style: 'destructive', onPress: () => { RegistroCampo.borrar(item.nombre); recargar(); } },
    ]);
  };

  // ── Registros de sensores (guía interior a 50 Hz, para reproducir en la PC) ──
  const exportarSensores = async (nombres) => {
    if (!nombres.length) return;
    setOcupado(true);
    try {
      const n = await RegistroSensores.exportar(nombres);
      if (n) Alert.alert('Listo', `${n} registro(s) de sensores guardado(s). Pásalos a la PC (carpeta de pruebas) para ReproductorRegistroTest.`);
    } catch (e) {
      Alert.alert('No se pudo guardar', String(e?.message ?? e));
    } finally {
      setOcupado(false);
    }
  };
  const resumenSensores = async (nombre) => {
    try {
      Alert.alert(fechaDeNombre(nombre), await RegistroSensores.resumen(nombre));
    } catch (e) {
      Alert.alert('No se pudo leer', String(e?.message ?? e));
    }
  };
  const borrarSensores = (nombre) => {
    Alert.alert('Borrar registro de sensores', `¿Borrar ${fechaDeNombre(nombre)}?`, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Borrar', style: 'destructive', onPress: () => { RegistroSensores.borrar(nombre); recargar(); } },
    ]);
  };

  const texto = isDark ? COLORS.textDark : COLORS.text;
  const sub = isDark ? COLORS.textSecondaryDark : COLORS.textSecondary;

  const renderItem = ({ item }) => (
    <View style={[styles.item, { backgroundColor: isDark ? COLORS.cardBgDark : '#F4F6FA' }]}>
      <Text style={[styles.itemTitulo, { color: texto }]}>
        {fechaDeNombre(item.nombre)} {item.actual ? '· en curso' : ''}
      </Text>
      <Text style={[styles.itemSub, { color: sub }]}>{tamaño(item.bytes)}</Text>
      <View style={styles.fila}>
        <Pressable style={styles.chip} onPress={() => verResumen(item)} accessibilityRole="button" accessibilityLabel={`Ver resumen del registro ${fechaDeNombre(item.nombre)}`}>
          <Text style={styles.chipTxt}>Resumen</Text>
        </Pressable>
        <Pressable style={styles.chip} onPress={() => exportar([item.nombre])} disabled={ocupado} accessibilityRole="button" accessibilityLabel={`Guardar en el teléfono el registro ${fechaDeNombre(item.nombre)}`}>
          <Text style={styles.chipTxt}>Guardar</Text>
        </Pressable>
        {!item.actual && (
          <Pressable style={[styles.chip, styles.chipBorrar]} onPress={() => borrar(item)} accessibilityRole="button" accessibilityLabel={`Borrar el registro ${fechaDeNombre(item.nombre)}`}>
            <Text style={[styles.chipTxt, { color: COLORS.error }]}>Borrar</Text>
          </Pressable>
        )}
      </View>
    </View>
  );

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: isDark ? COLORS.backgroundDark : COLORS.background }]}>
      <Text style={[styles.titulo, { color: texto }]} accessibilityRole="header">Registros de prueba</Text>
      <Text style={[styles.info, { color: sub }]}>
        {RegistroCampo.activo
          ? `Grabando ahora (${eventos} eventos desde que abriste esta pantalla). Cada vez que abres la app empieza un registro nuevo.`
          : 'El registro está apagado (FEATURES.registroCampo).'}
      </Text>
      <AccessibleButton
        label={ocupado ? 'Guardando…' : 'Guardar todos en el teléfono'}
        hint="Elige una carpeta, por ejemplo Descargas, y se copian ahí todos los registros"
        onPress={() => exportar(lista.map((l) => l.nombre))}
        disabled={ocupado || !lista.length}
      />
      {RegistroSensores.disponible && (
        <View style={{ gap: 6 }}>
          <Text style={[styles.subtitulo, { color: texto }]} accessibilityRole="header">Sensores de la guía interior</Text>
          <Text style={[styles.info, { color: sub }]}>
            {RegistroSensores.grabando
              ? 'Grabando ahora. Termina al llegar o al cancelar la guía.'
              : 'Se graba solo al pulsar «Guíame al andén». Durante la guía, 🚪 Puerta marca dónde está la persona de verdad.'}
          </Text>
          {sensores.slice(0, 5).map((r) => (
            <View key={r.nombre} style={[styles.item, { backgroundColor: isDark ? COLORS.cardBgDark : '#F1EEF9' }]}>
              <Text style={[styles.itemTitulo, { color: texto }]}>{fechaDeNombre(r.nombre)}</Text>
              <Text style={[styles.itemSub, { color: sub }]}>{tamaño(r.bytes)}</Text>
              <View style={styles.fila}>
                <Pressable style={styles.chip} onPress={() => resumenSensores(r.nombre)} accessibilityRole="button" accessibilityLabel={`Resumen del registro de sensores ${fechaDeNombre(r.nombre)}`}>
                  <Text style={styles.chipTxt}>Resumen</Text>
                </Pressable>
                <Pressable style={styles.chip} onPress={() => exportarSensores([r.nombre])} disabled={ocupado} accessibilityRole="button" accessibilityLabel={`Guardar en el teléfono el registro de sensores ${fechaDeNombre(r.nombre)}`}>
                  <Text style={styles.chipTxt}>Guardar</Text>
                </Pressable>
                <Pressable style={[styles.chip, styles.chipBorrar]} onPress={() => borrarSensores(r.nombre)} accessibilityRole="button" accessibilityLabel={`Borrar el registro de sensores ${fechaDeNombre(r.nombre)}`}>
                  <Text style={[styles.chipTxt, { color: COLORS.error }]}>Borrar</Text>
                </Pressable>
              </View>
            </View>
          ))}
          {sensores.length === 0 && <Text style={[styles.info, { color: sub }]}>Todavía no hay registros de sensores.</Text>}
        </View>
      )}
      <FlatList
        data={lista}
        keyExtractor={(i) => i.nombre}
        renderItem={renderItem}
        contentContainerStyle={{ paddingVertical: SPACING.md, gap: SPACING.sm }}
        ListEmptyComponent={<Text style={[styles.info, { color: sub }]}>Todavía no hay registros.</Text>}
      />
      <AccessibleButton label="Volver" onPress={() => navigation.goBack()} variant="secondary" />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, padding: SPACING.md, gap: SPACING.sm },
  titulo: { fontSize: 30, fontWeight: 'bold' },
  subtitulo: { fontSize: 22, fontWeight: 'bold', marginTop: SPACING.sm },
  info: { fontSize: 18, lineHeight: 24 },
  item: { borderRadius: BORDER_RADIUS.md, padding: SPACING.sm, gap: 4 },
  itemTitulo: { fontSize: 22, fontWeight: 'bold' },
  itemSub: { fontSize: 17 },
  fila: { flexDirection: 'row', gap: SPACING.sm, marginTop: 4, flexWrap: 'wrap' },
  chip: { minHeight: 48, paddingHorizontal: SPACING.md, borderRadius: 24, backgroundColor: COLORS.primaryLight, justifyContent: 'center' },
  chipBorrar: { backgroundColor: COLORS.errorBg },
  chipTxt: { fontSize: 18, fontWeight: 'bold', color: COLORS.primary },
});

export default RegistrosScreen;
