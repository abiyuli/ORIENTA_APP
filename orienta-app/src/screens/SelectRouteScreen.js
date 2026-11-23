import React, { useEffect, useCallback, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  AccessibilityInfo,
  Keyboard,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDispatch, useSelector } from 'react-redux';
import { HapticsService } from '../services/haptics/HapticsService';
import { setSelectedRoute, setAvailableRoutes } from '../redux/slices/routeSlice';
import { addFavorite, removeFavorite, loadFavorites } from '../redux/slices/favoritesSlice';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import { StorageService } from '../services/storage/StorageService';
import {
  buscarEstaciones,
  sugerirRutas,
  fraseRuta,
  lineasEnEstacion,
  enumerar,
} from '../services/routing/RoutePlanner';
import RouteCard from '../components/forms/RouteSelector';
import { useToqueDoble, fraseToque } from '../utils/toqueDoble';
import { COLORS, TYPOGRAPHY, SPACING, BORDER_RADIUS } from '../utils/constants';

const FAVORITES_KEY = '@orienta:favorites';
const ESPERA_LECTURA_MS = 800; // pausa al escribir antes de leer las coincidencias
const MAX_LEIDAS = 5;          // coincidencias que se leen solas al escribir

// Con TalkBack lo dice TalkBack; sin TalkBack, la voz de la app (antes ambas → doble).
const hablar = (msg) => AudioFeedbackService.anunciar(msg);

// ────────────────────────────────────────────────────────────────────────────
// Flujo:
//  1. "¿A dónde vas?": escribe el destino; mientras escribe se filtran TODAS
//     las estaciones y se leen las coincidencias. "Escuchar estaciones" las
//     nombra una por una (se resalta la que suena) y se puede tocar cualquiera.
//  2. Elegido el destino, se sugieren líneas (directas o con un transbordo),
//     se leen en voz alta y al tocar una empieza la navegación.
//  Toques (sin TalkBack): UNO corta la lectura y dice solo lo tocado; DOS lo
//  eligen. Con modoFavorito (desde Inicio → "Agregar ruta favorita") la línea
//  elegida se guarda en favoritos en vez de empezar el viaje.
// ────────────────────────────────────────────────────────────────────────────
const SelectRouteScreen = ({ navigation, route: navRoute }) => {
  const isDark = useColorScheme() === 'dark';
  const dispatch = useDispatch();
  const favoriteItems = useSelector((s) => s.favorites.items);

  const station = navRoute.params?.station; // origen: { id, name, ... }
  const stationId = station?.id;
  const modoFavorito = !!navRoute.params?.modoFavorito;
  const toque = useToqueDoble();

  const [query, setQuery] = useState('');
  const [destino, setDestino] = useState(null);
  const [sugerencias, setSugerencias] = useState([]);
  const [leyendoIdx, setLeyendoIdx] = useState(null);
  const [leyendo, setLeyendo] = useState(false);

  const detenerLecturaRef = useRef(null);
  const listaRef = useRef(null);

  const coincidencias = useMemo(
    () => buscarEstaciones(query, { excluirId: stationId }),
    [query, stationId]
  );

  // ── Favoritos ──────────────────────────────────────────────────────────────
  useEffect(() => {
    StorageService.get(FAVORITES_KEY).then((saved) => {
      if (saved?.length) dispatch(loadFavorites(saved));
    });
  }, [dispatch]);

  const favId = (r) => r.id;
  const isFavorite = useCallback((r) => favoriteItems.some((f) => f.id === favId(r)), [favoriteItems]);

  const agregarFavorito = useCallback(
    async (r) => {
      if (favoriteItems.some((f) => f.id === favId(r))) return;
      const nuevo = { id: favId(r), route: r, station, savedAt: Date.now() };
      dispatch(addFavorite(nuevo));
      await StorageService.set(FAVORITES_KEY, [...favoriteItems, nuevo]);
      await HapticsService.doublePulse();
    },
    [dispatch, favoriteItems, station]
  );

  const handleToggleFavorite = useCallback(
    async (r) => {
      const id = favId(r);
      if (favoriteItems.some((f) => f.id === id)) {
        dispatch(removeFavorite(id));
        await StorageService.set(FAVORITES_KEY, favoriteItems.filter((f) => f.id !== id));
        await HapticsService.light();
        hablar('Ruta eliminada de favoritos');
      } else {
        await agregarFavorito(r);
        hablar(`${r.spokenName} hasta ${r.destino.name} guardada en favoritos`);
      }
    },
    [dispatch, favoriteItems, agregarFavorito]
  );

  // ── Lectura en voz ─────────────────────────────────────────────────────────
  const detenerLectura = useCallback(() => {
    detenerLecturaRef.current?.();
    detenerLecturaRef.current = null;
    setLeyendoIdx(null);
    setLeyendo(false);
  }, []);

  useEffect(() => () => detenerLectura(), [detenerLectura]);

  // Bienvenida
  useEffect(() => {
    const lineas = stationId ? lineasEnEstacion(stationId).map((l) => l.nombre) : [];
    hablar(
      (modoFavorito
        ? `Nueva ruta favorita desde ${station?.name ?? 'tu estación'}. `
        : `Estás en ${station?.name ?? 'tu estación'}. `) +
        (lineas.length ? `Pasan ${enumerar(lineas)}. ` : '') +
        '¿A dónde vas? Escribe el nombre de tu destino, o toca Escuchar estaciones para oírlas todas. ' +
        'Toca una estación una vez para escuchar su nombre y dos veces para elegirla.',
      600
    );
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Mientras escribe: leer cuántas coincidencias hay y las primeras.
  useEffect(() => {
    if (destino || !query.trim()) return undefined;
    const t = setTimeout(() => {
      detenerLectura();
      const n = coincidencias.length;
      if (n === 0) {
        hablar(`No hay estaciones que coincidan con ${query}.`);
      } else if (n === 1) {
        hablar(`Una coincidencia: ${coincidencias[0].name}. Tócala dos veces para elegirla.`);
      } else {
        const primeras = coincidencias.slice(0, MAX_LEIDAS).map((e) => e.name);
        hablar(
          `${n} coincidencias: ${enumerar(primeras)}` +
            (n > MAX_LEIDAS ? `, y ${n - MAX_LEIDAS} más.` : '.')
        );
      }
    }, ESPERA_LECTURA_MS);
    return () => clearTimeout(t);
  }, [query, coincidencias, destino, detenerLectura]);

  const escucharEstaciones = useCallback(() => {
    if (detenerLecturaRef.current) {
      detenerLectura();
      AudioFeedbackService.anunciar('Lectura detenida');
      return;
    }
    Keyboard.dismiss();
    const lista = coincidencias;
    const textos = [
      `${lista.length} estaciones. Cuando escuches la tuya, tócala dos veces.`,
      ...lista.map((e) => e.name),
    ];
    setLeyendo(true);
    detenerLecturaRef.current = AudioFeedbackService.speakSequence(textos, {
      onItem: (i) => {
        const idx = i - 1;
        setLeyendoIdx(idx >= 0 ? idx : null);
        if (idx >= 0) listaRef.current?.scrollToIndex({ index: idx, viewPosition: 0.3, animated: true });
      },
      onDone: () => {
        detenerLecturaRef.current = null;
        setLeyendoIdx(null);
        setLeyendo(false);
      },
    });
  }, [coincidencias, detenerLectura]);

  // ── Elegir destino → sugerir líneas ────────────────────────────────────────
  const leerSugerencias = useCallback((dest, lista) => {
    if (!lista.length) {
      hablar(`No encontré líneas del Metropolitano entre ${station?.name} y ${dest.name}.`);
      return;
    }
    const frases = lista.slice(0, 3).map((r, i) => fraseRuta(r, lista.length > 1 ? i + 1 : 0));
    hablar(
      `Destino: ${dest.name}. ` +
        (lista.length === 1 ? 'Te sugiero una opción. ' : `Te sugiero ${lista.length} opciones. `) +
        frases.join(' ') +
        (modoFavorito
          ? ' Toca una opción una vez para escucharla y dos veces para guardarla en favoritos.'
          : ' Toca una opción una vez para escucharla y dos veces para empezar.'),
      800
    );
  }, [station, modoFavorito]);

  const elegirDestino = useCallback(
    async (dest) => {
      detenerLectura();
      Keyboard.dismiss();
      await HapticsService.doublePulse();
      const lista = stationId ? sugerirRutas(stationId, dest.id) : [];
      setDestino(dest);
      setSugerencias(lista);
      dispatch(setAvailableRoutes(lista));
      leerSugerencias(dest, lista);
    },
    [detenerLectura, dispatch, leerSugerencias, stationId]
  );

  const cambiarDestino = useCallback(async () => {
    await HapticsService.light();
    setDestino(null);
    setSugerencias([]);
    setQuery('');
    hablar('Elige otro destino. Escribe su nombre o toca Escuchar estaciones.');
  }, []);

  const handleSelectRoute = useCallback(
    async (r) => {
      detenerLectura();
      if (modoFavorito) {
        await agregarFavorito(r);
        AudioFeedbackService.leerAhora(
          `Ruta favorita guardada: ${r.spokenName} desde ${station?.name} hasta ${r.destino.name}. Ya está en tu pantalla de inicio.`
        );
        navigation.navigate('Home');
        return;
      }
      await HapticsService.doublePulse();
      AudioFeedbackService.anunciar(`Seleccionaste ${r.spokenName} hasta ${r.destino.name}`);
      dispatch(setSelectedRoute(r));
      navigation.navigate('Navigation', { route: r, station });
    },
    [detenerLectura, dispatch, navigation, station, modoFavorito, agregarFavorito]
  );

  // 1 toque: escuchar la opción; 2 toques: elegirla.
  const tocarRuta = useCallback(
    (r) =>
      toque(`ruta:${r.id}`, {
        leer: ({ primera }) => {
          detenerLectura();
          HapticsService.light();
          AudioFeedbackService.leerAhora(
            fraseToque(fraseRuta(r, 0), primera, modoFavorito ? 'guardarla' : 'empezar')
          );
        },
        elegir: () => handleSelectRoute(r),
      }),
    [toque, detenerLectura, handleSelectRoute, modoFavorito]
  );

  const tocarEstacion = useCallback(
    (item, index) =>
      toque(`est:${item.id}`, {
        leer: ({ primera }) => {
          detenerLectura();
          setLeyendoIdx(index);
          HapticsService.light();
          AudioFeedbackService.leerAhora(fraseToque(item.name, primera));
        },
        elegir: () => elegirDestino(item),
      }),
    [toque, detenerLectura, elegirDestino]
  );

  const handleGoBack = useCallback(async () => {
    detenerLectura();
    await HapticsService.light();
    AudioFeedbackService.anunciar('Volviendo');
    navigation.goBack();
  }, [detenerLectura, navigation]);

  // ── Colores ────────────────────────────────────────────────────────────────
  const bgColor = isDark ? COLORS.backgroundDark : COLORS.background;
  const textColor = isDark ? COLORS.textDark : COLORS.text;
  const subColor = isDark ? COLORS.textSecondaryDark : COLORS.textSecondary;
  const borderColor = isDark ? COLORS.borderDark : COLORS.border;

  const Volver = (
    <TouchableOpacity
      style={styles.backBtn}
      onPress={handleGoBack}
      accessibilityLabel="Volver"
      accessibilityHint="Regresa para cambiar tu estación de origen"
      accessibilityRole="button"
    >
      <Text style={[styles.backText, isDark && { color: COLORS.primaryOnDark }]}>← Volver</Text>
    </TouchableOpacity>
  );

  const Origen = (
    <View
      style={[styles.headerCard, isDark && styles.headerCardDark]}
      accessible
      accessibilityRole="header"
      accessibilityLabel={
        (modoFavorito ? 'Nueva ruta favorita. ' : '') +
        (destino ? `Desde ${station?.name} hasta ${destino.name}` : `Desde ${station?.name}. ¿A dónde vas?`)
      }
    >
      {modoFavorito ? (
        <Text style={[styles.headerLabel, { color: subColor }]}>★ Nueva ruta favorita</Text>
      ) : null}
      <Text style={[styles.headerLabel, { color: subColor }]}>Desde</Text>
      <Text style={[styles.headerTitle, { color: textColor }]}>{station?.name ?? 'Estación'}</Text>
      {destino ? (
        <>
          <Text style={[styles.headerLabel, { color: subColor }]}>Hasta</Text>
          <Text style={[styles.headerTitle, { color: isDark ? COLORS.primaryOnDark : COLORS.primary }]}>{destino.name}</Text>
        </>
      ) : null}
    </View>
  );

  // ── Paso 2: sugerencias ────────────────────────────────────────────────────
  if (destino) {
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: bgColor }]}>
        <FlatList
          data={sugerencias}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <RouteCard
              route={item}
              onSelect={tocarRuta}
              onToggleFavorite={modoFavorito ? undefined : handleToggleFavorite}
              isFavorite={isFavorite(item)}
              isDark={isDark}
            />
          )}
          ListHeaderComponent={
            <View>
              {Volver}
              {Origen}
              <View style={styles.actionsRow}>
                <TouchableOpacity
                  style={[styles.actionBtn, styles.actionSecondary]}
                  onPress={cambiarDestino}
                  accessibilityRole="button"
                  accessibilityLabel="Cambiar destino"
                  accessibilityHint="Vuelve a la lista de estaciones"
                >
                  <Text style={[styles.actionSecondaryText, isDark && { color: COLORS.primaryOnDark }]}>Cambiar destino</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, styles.actionSecondary]}
                  onPress={() => leerSugerencias(destino, sugerencias)}
                  accessibilityRole="button"
                  accessibilityLabel="Escuchar opciones otra vez"
                >
                  <Text style={[styles.actionSecondaryText, isDark && { color: COLORS.primaryOnDark }]}>🔊 Repetir opciones</Text>
                </TouchableOpacity>
              </View>
              <Text
                style={[styles.sectionTitle, { color: textColor }]}
                accessibilityRole="header"
              >
                {sugerencias.length ? 'Líneas sugeridas' : 'Sin líneas disponibles'}
              </Text>
            </View>
          }
          ListEmptyComponent={
            <Text style={[styles.emptyText, { color: subColor }]}>
              No hay líneas del Metropolitano que conecten estas estaciones.
            </Text>
          }
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        />
      </SafeAreaView>
    );
  }

  // ── Paso 1: elegir destino ─────────────────────────────────────────────────
  return (
    <SafeAreaView style={[styles.root, { backgroundColor: bgColor }]}>
      <View style={styles.top}>
        {Volver}
        {Origen}

        <TextInput
          style={[
            styles.searchInput,
            { backgroundColor: isDark ? COLORS.cardBgDark : COLORS.background, color: textColor, borderColor: COLORS.primary },
          ]}
          placeholder="Escribe tu destino…"
          placeholderTextColor={subColor}
          value={query}
          onChangeText={(t) => {
            if (detenerLecturaRef.current) detenerLectura();
            setQuery(t);
          }}
          accessibilityLabel="Destino"
          accessibilityHint="Escribe el nombre de la estación a la que vas. Las coincidencias se leen en voz alta."
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          onSubmitEditing={() => coincidencias.length === 1 && elegirDestino(coincidencias[0])}
        />

        <TouchableOpacity
          style={[styles.actionBtn, leyendo ? styles.actionStop : styles.actionPrimary]}
          onPress={escucharEstaciones}
          accessibilityRole="button"
          accessibilityLabel={leyendo ? 'Detener lectura' : `Escuchar estaciones. ${coincidencias.length} en la lista`}
          accessibilityHint={leyendo ? undefined : 'Nombra las estaciones una por una. Toca la que quieras al escucharla.'}
        >
          <Text style={styles.actionPrimaryText}>
            {leyendo ? '■ Detener lectura' : `🔊 Escuchar estaciones (${coincidencias.length})`}
          </Text>
        </TouchableOpacity>
      </View>

      <FlatList
        ref={listaRef}
        data={coincidencias}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.listContent}
        onScrollToIndexFailed={({ index }) =>
          listaRef.current?.scrollToOffset({ offset: index * ITEM_ALTO, animated: true })
        }
        getItemLayout={(_, index) => ({ length: ITEM_ALTO, offset: ITEM_ALTO * index, index })}
        accessibilityLabel={`Lista de destinos. ${coincidencias.length} estaciones.`}
        renderItem={({ item, index }) => {
          const activo = index === leyendoIdx;
          const lineas = lineasEnEstacion(item.id);
          return (
            <TouchableOpacity
              style={[
                styles.item,
                { borderBottomColor: borderColor },
                activo && { backgroundColor: isDark ? COLORS.surfaceDark : COLORS.primaryLight },
              ]}
              onPress={() => tocarEstacion(item, index)}
              accessibilityRole="button"
              accessibilityLabel={`${item.name}. ${lineas.length} ${lineas.length === 1 ? 'línea' : 'líneas'}. ${index + 1} de ${coincidencias.length}`}
            >
              <View style={styles.itemRow} importantForAccessibility="no-hide-descendants">
                <Text style={[styles.itemName, { color: activo ? COLORS.primary : textColor }]} numberOfLines={1}>
                  {activo ? '🔊 ' : ''}{item.name}
                </Text>
                <Text style={[styles.itemLines, { color: subColor }]} numberOfLines={1}>
                  {lineas.map((l) => l.codigo).join(' · ')}
                </Text>
              </View>
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          <Text style={[styles.emptyText, { color: subColor }]}>
            No hay estaciones con ese nombre.
          </Text>
        }
      />
    </SafeAreaView>
  );
};

const ITEM_ALTO = 76;

// ── Estilos ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  root: { flex: 1 },
  top: { paddingHorizontal: SPACING.lg, gap: SPACING.sm },
  listContent: { paddingHorizontal: SPACING.lg, paddingBottom: SPACING.xl },
  backBtn: { paddingVertical: SPACING.sm, alignSelf: 'flex-start', minHeight: 52, minWidth: 52, justifyContent: 'center' },
  backText: { ...TYPOGRAPHY.body, color: COLORS.primary, fontWeight: '600' },
  headerCard: {
    backgroundColor: COLORS.primaryLight,
    borderRadius: BORDER_RADIUS.lg,
    padding: SPACING.md,
    borderLeftWidth: 4,
    borderLeftColor: COLORS.primary,
    marginBottom: SPACING.sm,
  },
  headerCardDark: { backgroundColor: '#1E3A5F' },
  headerLabel: { ...TYPOGRAPHY.small },
  headerTitle: { fontSize: 28, fontWeight: 'bold', lineHeight: 36 },
  searchInput: {
    borderWidth: 2,
    borderRadius: BORDER_RADIUS.md,
    paddingHorizontal: SPACING.md,
    minHeight: 64,
    ...TYPOGRAPHY.body,
  },
  actionsRow: { flexDirection: 'row', gap: SPACING.sm, marginBottom: SPACING.md },
  actionBtn: {
    flex: 1,
    minHeight: 64,
    borderRadius: BORDER_RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  actionPrimary: { backgroundColor: COLORS.primary },
  actionStop: { backgroundColor: COLORS.error },
  actionPrimaryText: { color: '#FFFFFF', fontSize: 22, fontWeight: 'bold' },
  actionSecondary: { borderWidth: 2, borderColor: COLORS.primary },
  actionSecondaryText: { color: COLORS.primary, fontSize: 20, fontWeight: 'bold', textAlign: 'center' },
  sectionTitle: { ...TYPOGRAPHY.subtitle, fontWeight: '700', marginBottom: SPACING.sm },
  item: {
    height: ITEM_ALTO,
    justifyContent: 'center',
    paddingHorizontal: SPACING.sm,
    borderBottomWidth: 1,
    borderRadius: BORDER_RADIUS.sm,
  },
  itemRow: { gap: 2 },
  itemName: { ...TYPOGRAPHY.body, fontWeight: '600' },
  itemLines: { fontSize: 18 },
  emptyText: { ...TYPOGRAPHY.body, textAlign: 'center', paddingTop: SPACING.xl },
});

export default SelectRouteScreen;
