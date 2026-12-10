import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, Modal, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HapticsService } from '../services/haptics/HapticsService';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import { buscarEstaciones, sugerirRutas } from '../services/routing/RoutePlanner';
import StationPicker from '../components/forms/StationPicker';
import { useFavoritos } from '../hooks/useFavoritos';
import { useToqueDoble, fraseToque } from '../utils/toqueDoble';
import { COLORS, SPACING, BORDER_RADIUS } from '../utils/constants';

// ────────────────────────────────────────────────────────────────────────────
// "Elige tus rutas favoritas" (como elegir tus películas en Netflix):
// una cuadrícula con una tarjeta por destino desde tu estación, con la mejor
// línea. Un toque la lee; dos toques la marcan ★ o la desmarcan.
// "Cambiar origen" para guardar rutas que empiezan en otra estación.
// Arriba van SIEMPRE las que ya son favoritas (de cualquier origen): elegir
// una otra vez la quita. Una quitada sigue a la vista (☆) hasta salir, por si
// se quiere volver a marcar.
// ────────────────────────────────────────────────────────────────────────────
const ElegirFavoritasScreen = ({ navigation, route: navRoute }) => {
  const isDark = useColorScheme() === 'dark';
  const [origen, setOrigen] = useState(navRoute.params?.station ?? null);
  const [picker, setPicker] = useState(!navRoute.params?.station);
  const [tocadaId, setTocadaId] = useState(null);
  const { items, es, agregar, quitar } = useFavoritos();
  const toque = useToqueDoble();

  // Favoritas vistas en esta pantalla: { route, station } por id (no se
  // borran al quitarlas, para que la tarjeta no desaparezca bajo el dedo).
  const [vistas, setVistas] = useState([]);
  useEffect(() => {
    setVistas((v) => {
      const nuevas = items.filter((f) => !v.some((x) => x.route.id === f.id));
      return nuevas.length ? [...v, ...nuevas.map((f) => ({ route: f.route, station: f.station }))] : v;
    });
  }, [items]);

  const catalogo = useMemo(() => {
    const arriba = vistas.map((v) => ({ ...v, yaElegida: true }));
    if (!origen) return arriba;
    const ids = new Set(vistas.map((v) => v.route.id));
    const resto = buscarEstaciones('', { excluirId: origen.id })
      .map((d) => sugerirRutas(origen.id, d.id)[0])
      .filter((r) => r && !ids.has(r.id))
      .map((r) => ({ route: r, station: origen }));
    return [...arriba, ...resto];
  }, [origen, vistas]);

  useEffect(() => {
    if (!origen) {
      AudioFeedbackService.anunciar('Elige tus rutas favoritas. Primero, ¿desde qué estación sales?');
      return;
    }
    AudioFeedbackService.anunciar(
      `Elige tus rutas favoritas desde ${origen.name}. ` +
        (items.length ? `Arriba están tus ${items.length} favoritas: elige una otra vez para quitarla. ` : '') +
        'Toca una tarjeta una vez para escucharla y dos veces para marcarla o quitarla. Al terminar, toca Listo.'
    );
  }, [origen]); // eslint-disable-line react-hooks/exhaustive-deps

  const alternar = async (r, station) => {
    if (es(r)) {
      await quitar(r.id);
      await HapticsService.light();
      AudioFeedbackService.leerAhora(`Quitada de favoritas: ${r.destino.name}. Si la eliges otra vez, vuelve.`);
    } else {
      await agregar(r, station);
      await HapticsService.doublePulse();
      AudioFeedbackService.leerAhora(`Favorita: ${r.destino.name}, en ${r.spokenName}.`);
    }
  };

  const tocar = (r, station) =>
    toque(r.id, {
      leer: ({ primera }) => {
        setTocadaId(r.id);
        HapticsService.light();
        const desde = station?.id !== origen?.id ? ` desde ${station?.name}` : '';
        const estado = es(r) ? ' Ya es favorita; toca dos veces para quitarla.' : '';
        const base = `${r.destino.name}${desde}, en ${r.spokenName}, ${r.paradas} paradas.${estado}`;
        AudioFeedbackService.leerAhora(es(r) ? base : fraseToque(base, primera, 'marcarla'));
      },
      elegir: () => alternar(r, station),
    });

  const listo = async () => {
    await HapticsService.light();
    AudioFeedbackService.anunciar(
      items.length ? `Listo. Tienes ${items.length} ${items.length === 1 ? 'ruta favorita' : 'rutas favoritas'}.` : 'Listo.'
    );
    navigation.goBack();
  };

  const bg = isDark ? COLORS.backgroundDark : COLORS.background;
  const texto = isDark ? COLORS.textDark : COLORS.text;
  const sub = isDark ? COLORS.textSecondaryDark : COLORS.textSecondary;

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: bg }]}>
      <View style={styles.top}>
        <Text style={[styles.titulo, { color: texto }]} accessibilityRole="header">
          ★ Elige tus rutas favoritas
        </Text>
        <View style={styles.filaOrigen}>
          <Text style={[styles.origen, { color: sub }]} numberOfLines={1}>
            Desde <Text style={{ color: texto, fontWeight: '700' }}>{origen?.name ?? '—'}</Text>
          </Text>
          <TouchableOpacity
            style={styles.btnOrigen}
            onPress={() => {
              setPicker(true);
              AudioFeedbackService.anunciar('¿Desde qué estación sales? Toca una vez para escuchar y dos veces para elegir.');
            }}
            accessibilityRole="button"
            accessibilityLabel={`Cambiar estación de origen. Ahora: ${origen?.name ?? 'ninguna'}`}
          >
            <Text style={[styles.btnOrigenTexto, isDark && { color: COLORS.primaryOnDark }]}>Cambiar origen</Text>
          </TouchableOpacity>
        </View>
      </View>

      <FlatList
        data={catalogo}
        keyExtractor={(c) => c.route.id}
        numColumns={2}
        columnWrapperStyle={styles.columnas}
        contentContainerStyle={styles.lista}
        accessibilityLabel={`${catalogo.length} destinos desde ${origen?.name ?? ''}`}
        renderItem={({ item: { route: r, station } }) => {
          const fav = es(r);
          const otroOrigen = station?.id !== origen?.id;
          return (
            <TouchableOpacity
              style={[
                styles.tarjeta,
                { backgroundColor: r.color ?? COLORS.primary },
                tocadaId === r.id && styles.tarjetaTocada,
              ]}
              onPress={() => tocar(r, station)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityState={{ selected: fav }}
              accessibilityLabel={`${fav ? 'Favorita: ' : ''}${r.destino.name}${otroOrigen ? ` desde ${station?.name}` : ''}, en ${r.spokenName}, ${r.paradas} paradas`}
            >
              <View importantForAccessibility="no-hide-descendants" style={styles.tarjetaDentro}>
                <Text style={styles.estrella}>{fav ? '★' : '☆'}</Text>
                <Text style={styles.destino} numberOfLines={2}>{r.destino.name}</Text>
                {otroOrigen ? <Text style={styles.linea} numberOfLines={1}>desde {station?.name}</Text> : null}
                <Text style={styles.linea} numberOfLines={1}>{r.name}</Text>
                <Text style={styles.linea}>{r.paradas} paradas</Text>
              </View>
            </TouchableOpacity>
          );
        }}
      />

      <View style={[styles.pie, { backgroundColor: bg }]}>
        <TouchableOpacity
          style={styles.btnListo}
          onPress={listo}
          accessibilityRole="button"
          accessibilityLabel={`Listo. ${items.length} ${items.length === 1 ? 'favorita' : 'favoritas'}`}
        >
          <Text style={styles.btnListoTexto}>Listo ({items.length} ★)</Text>
        </TouchableOpacity>
      </View>

      <Modal visible={picker} animationType="slide" onRequestClose={() => (origen ? setPicker(false) : navigation.goBack())}>
        <SafeAreaView style={[styles.root, { backgroundColor: bg, padding: SPACING.lg }]}>
          <Text style={[styles.titulo, { color: texto }]} accessibilityRole="header">
            ¿Desde dónde sales?
          </Text>
          <StationPicker
            selectedId={origen?.id}
            onSelect={(st) => {
              setOrigen(st);
              setPicker(false);
            }}
          />
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  top: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.md, gap: SPACING.sm },
  titulo: { fontSize: 26, fontWeight: 'bold', lineHeight: 34, marginBottom: SPACING.xs },
  filaOrigen: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, marginBottom: SPACING.sm },
  origen: { flex: 1, fontSize: 20 },
  btnOrigen: {
    minHeight: 52, paddingHorizontal: SPACING.md, borderRadius: BORDER_RADIUS.md,
    borderWidth: 2, borderColor: COLORS.primary, justifyContent: 'center',
  },
  btnOrigenTexto: { color: COLORS.primary, fontSize: 18, fontWeight: 'bold' },
  lista: { paddingHorizontal: SPACING.lg, paddingBottom: 110 },
  columnas: { gap: SPACING.sm, marginBottom: SPACING.sm },
  tarjeta: { flex: 1, minHeight: 150, borderRadius: BORDER_RADIUS.lg, padding: SPACING.md },
  tarjetaTocada: { borderWidth: 4, borderColor: '#FFD54A' },
  tarjetaDentro: { flex: 1, gap: 2 },
  estrella: { fontSize: 30, color: '#FFD54A', alignSelf: 'flex-end', lineHeight: 34 },
  destino: { color: '#FFFFFF', fontSize: 22, fontWeight: 'bold', lineHeight: 28 },
  linea: { color: '#FFFFFF', fontSize: 18 },
  pie: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: SPACING.lg },
  btnListo: {
    minHeight: 64, borderRadius: BORDER_RADIUS.md, backgroundColor: COLORS.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  btnListoTexto: { color: '#FFFFFF', fontSize: 22, fontWeight: 'bold' },
});

export default ElegirFavoritasScreen;
