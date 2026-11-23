import React, { useRef, useMemo, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
// react-native-webview no está en Expo Go (SDK 49+). Se carga con try/catch
// para que el fallo sea silencioso y use RouteVisualization como fallback.
let WebViewNative = null;
try {
  WebViewNative = require('react-native-webview').WebView;
} catch {
  // Expo Go: WebView no disponible, se usará la visualización de lista
}
import { useSelector } from 'react-redux';
import { COLORS, SPACING, TYPOGRAPHY } from '../../utils/constants';
import { FEATURES } from '../../config/appConfig';

// ── HTML de Leaflet + OpenStreetMap ─────────────────────────────────────────
// Generado una vez por ruta. La posición del usuario se actualiza via injectJavaScript.
const buildMapHtml = (stops, routeColor, currentStopIndex, shapeCoords) => {
  const validStops  = stops.filter((s) => s.coords);
  const stopsJson   = JSON.stringify(validStops);
  const shapeJson   = JSON.stringify(shapeCoords ?? null);
  const centerLat   = validStops[0]?.coords.latitude  ?? -12.0464;
  const centerLng   = validStops[0]?.coords.longitude ?? -77.0428;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"/>
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    * { box-sizing: border-box; }
    html, body { height: 100%; width: 100%; margin: 0; padding: 0; overflow: hidden; background: #aad3df; }
    #map { position: absolute; top: 0; left: 0; right: 0; bottom: 0; background: #aad3df; }
    #overlay { position: absolute; top: 0; left: 0; right: 0; bottom: 0; background: #f0f4ff; display: flex; flex-direction: column; align-items: center; justify-content: center; z-index: 9999; font-family: sans-serif; }
    #overlay p { color: #555; font-size: 16px; margin: 8px 20px; text-align: center; }
    #overlay .err { color: #cc0000; font-size: 14px; }
    .lbl-current {
      background: ${routeColor};
      color: #fff;
      padding: 4px 10px;
      border-radius: 6px;
      font: bold 13px/1.4 sans-serif;
      white-space: nowrap;
      box-shadow: 0 2px 6px rgba(0,0,0,.35);
    }
    .lbl-dest {
      background: #CC0000;
      color: #fff;
      padding: 4px 10px;
      border-radius: 6px;
      font: bold 13px/1.4 sans-serif;
      white-space: nowrap;
      box-shadow: 0 2px 6px rgba(0,0,0,.35);
    }
    .leaflet-control-attribution { font-size: 9px; }
  </style>
</head>
<body>
<div id="overlay"><p>Cargando mapa...</p></div>
<div id="map"></div>
<script>
  window.onerror = function(msg) {
    var el = document.getElementById('overlay');
    if (el) { el.style.display = 'flex'; el.innerHTML = '<p class="err">Error al cargar el mapa</p><p>' + msg + '</p><p>Verifica tu conexión a internet</p>'; }
    return false;
  };

  var stops = ${stopsJson};
  var shapeCoords = ${shapeJson};
  var currentIndex = ${currentStopIndex};
  var routeColor = '${routeColor}';
  var userMarker = null;
  var map = null;

  function initMap() {
    map = L.map('map', {
      zoomControl: true,
      attributionControl: true,
      fadeAnimation: false,
      markerZoomAnimation: false,
    }).setView([${centerLat}, ${centerLng}], 14);

    // ── Tiles OpenStreetMap — gratuito, sin API key ──────────────────────
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>',
      maxZoom: 19,
      subdomains: ['a','b','c'],
    }).addTo(map);

    if (stops.length > 0) {
      var stopCoords = stops.map(function(s) {
        return [s.coords.latitude, s.coords.longitude];
      });

      // Trazado real (snap-to-road) si está disponible; si no, línea entre paradas
      var lineCoords = shapeCoords && shapeCoords.length > 0 ? shapeCoords : stopCoords;
      L.polyline(lineCoords, { color: routeColor, weight: 5, opacity: 0.85 }).addTo(map);

      // La vista se ajusta a las paradas (más compacto que el trazado completo)
      map.fitBounds(L.latLngBounds(stopCoords), { padding: [60, 60] });

      // Marcadores de paraderos
      stops.forEach(function(stop, i) {
        var isPast        = i < currentIndex;
        var isCurrent     = i === currentIndex;
        var isDestination = i === stops.length - 1;

        var fillColor = isPast        ? '#AAAAAA'
                      : isCurrent    ? routeColor
                      : isDestination ? '#CC0000'
                      : routeColor;

        L.circleMarker([stop.coords.latitude, stop.coords.longitude], {
          radius:      isCurrent ? 12 : isDestination ? 11 : 7,
          fillColor:   fillColor,
          color:       '#FFFFFF',
          weight:      2.5,
          fillOpacity: isPast ? 0.3 : 0.92,
        }).addTo(map).bindPopup('<b>' + stop.name + '</b>');

        if (isCurrent) {
          L.marker([stop.coords.latitude, stop.coords.longitude], {
            icon: L.divIcon({
              className: '',
              html: '<div class="lbl-current">&#9654; ' + stop.name + '</div>',
              iconAnchor: [-10, 22],
            }),
            interactive: false,
          }).addTo(map);
        } else if (isDestination && !isPast) {
          L.marker([stop.coords.latitude, stop.coords.longitude], {
            icon: L.divIcon({
              className: '',
              html: '<div class="lbl-dest">&#9873; ' + stop.name + '</div>',
              iconAnchor: [-10, 22],
            }),
            interactive: false,
          }).addTo(map);
        }
      });
    }

    // Hide loading overlay, then force size recalc after WebView settles
    var ov = document.getElementById('overlay');
    if (ov) ov.style.display = 'none';

    setTimeout(function() {
      map.invalidateSize({ animate: false });
      if (stops.length > 0) {
        var coords = stops.map(function(s) {
          return [s.coords.latitude, s.coords.longitude];
        });
        map.fitBounds(L.latLngBounds(stopCoords), { padding: [60, 60], animate: false });
      }
    }, 300);

    window.addEventListener('resize', function() {
      map.invalidateSize({ animate: false });
    });
  }

  // ── Actualiza posición del usuario ────────────────────────────────────────
  function updateLocation(lat, lng) {
    if (!map) return;
    if (userMarker) {
      userMarker.setLatLng([lat, lng]);
    } else {
      userMarker = L.circleMarker([lat, lng], {
        radius: 11, fillColor: '#007AFF',
        color: '#FFFFFF', weight: 3, fillOpacity: 1,
      }).addTo(map).bindPopup('Tu ubicación');
    }
  }

  function handleMessage(event) {
    try {
      var msg = JSON.parse(event.data);
      if (msg.type === 'updateLocation') updateLocation(msg.lat, msg.lng);
    } catch(e) {}
  }
  document.addEventListener('message', handleMessage);
  window.addEventListener('message', handleMessage);

  // Iniciar cuando Leaflet esté listo
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMap);
  } else {
    initMap();
  }
</script>
</body>
</html>`;
};

// ── Visualización de ruta (modo offline o sin internet) ─────────────────────
const RouteVisualization = ({ stops, currentStopIndex, routeColor, style }) => (
  <View style={[styles.vizRoot, style]}>
    <ScrollView contentContainerStyle={styles.vizContent}>
      <Text style={styles.vizHeader}>RUTA — modo offline</Text>
      {stops.map((stop, i) => {
        const isPast = i < currentStopIndex;
        const isCurrent = i === currentStopIndex;
        const isDestination = i === stops.length - 1;

        return (
          <View key={stop.name} style={styles.vizRow}>
            <View style={styles.vizTrack}>
              <View
                style={[
                  styles.vizDot,
                  isPast && { backgroundColor: COLORS.textSecondary, borderColor: COLORS.textSecondary },
                  isCurrent && { backgroundColor: routeColor, borderColor: routeColor, transform: [{ scale: 1.4 }] },
                  isDestination && !isCurrent && { borderColor: '#CC0000', borderWidth: 3 },
                ]}
              />
              {i < stops.length - 1 && (
                <View
                  style={[
                    styles.vizLine,
                    { backgroundColor: isPast ? COLORS.textSecondary : COLORS.border },
                  ]}
                />
              )}
            </View>

            <Text
              style={[
                styles.vizName,
                isCurrent && { color: routeColor, fontWeight: 'bold' },
                isPast && { color: COLORS.textSecondary, textDecorationLine: 'line-through' },
                isDestination && !isCurrent && { color: '#CC0000', fontWeight: '600' },
              ]}
              accessible
              accessibilityLabel={
                isCurrent
                  ? `Próxima: ${stop.name}`
                  : isPast
                  ? `Pasada: ${stop.name}`
                  : isDestination
                  ? `Destino: ${stop.name}`
                  : stop.name
              }
            >
              {stop.name}
              {isCurrent ? '  ← Aquí' : ''}
              {isDestination && !isCurrent ? '  🏁' : ''}
            </Text>
          </View>
        );
      })}
    </ScrollView>
  </View>
);

// ── Progreso de la ruta (vista por defecto) ─────────────────────────────────
// Reemplaza al mapa de calles: el mapa (Leaflet + OpenStreetMap en un WebView)
// necesitaba internet y en el celular de prueba se veía en negro. Para quien
// conserva la visión central, una lista grande y de alto contraste de lo que
// viene sirve más que un mapa: próxima parada, las siguientes y el destino.
const ProgresoRuta = ({ stops, currentStopIndex, routeColor }) => {
  const ultima = stops.length - 1;
  const proxima = stops[currentStopIndex];
  const siguientes = stops.slice(currentStopIndex + 1, Math.min(currentStopIndex + 4, ultima));
  const faltan = Math.max(ultima - currentStopIndex, 0);
  const destino = stops[ultima];
  const esDestino = currentStopIndex >= ultima;
  return (
    <View style={styles.progRoot} importantForAccessibility="no-hide-descendants">
      <Text style={styles.progEtiqueta}>{esDestino ? 'TU DESTINO' : 'PRÓXIMA PARADA'}</Text>
      <Text style={[styles.progProxima, { color: routeColor }]} numberOfLines={2}>
        {proxima?.name ?? '—'}
      </Text>
      {!esDestino && (
        <Text style={styles.progFaltan}>
          {faltan === 1 ? 'Falta 1 parada' : `Faltan ${faltan} paradas`}
        </Text>
      )}
      {siguientes.map((s, i) => (
        <Text key={`${s.name}-${i}`} style={styles.progSiguiente} numberOfLines={1}>
          ↓ {s.name}
        </Text>
      ))}
      {!esDestino && destino && (
        <Text style={styles.progDestino} numberOfLines={1}>
          {ultima - currentStopIndex > siguientes.length + 1 ? '⋮  ' : ''}Destino: {destino.name}
        </Text>
      )}
    </View>
  );
};

// ── MapViewer principal ──────────────────────────────────────────────────────
const MapViewer = ({
  stops = [],
  shapeCoords = null,
  currentPosition,
  routeColor = COLORS.primary,
  currentStopIndex = 0,
}) => {
  const webViewRef = useRef(null);
  const [webViewReady, setWebViewReady] = useState(false);
  const isOffline = useSelector((s) => s.ui.isOffline);

  // Regenerar HTML solo cuando cambia la ruta o el índice de paradero
  const html = useMemo(
    () => buildMapHtml(stops, routeColor, currentStopIndex, shapeCoords),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(stops), routeColor, currentStopIndex]
  );

  // Actualizar marcador de posición del usuario sin recargar el mapa
  useEffect(() => {
    if (!webViewReady || !currentPosition || !webViewRef.current) return;
    const js = `
      updateLocation(${currentPosition.latitude}, ${currentPosition.longitude});
      true;
    `;
    webViewRef.current.injectJavaScript(js);
  }, [currentPosition, webViewReady]);

  // Por defecto: progreso de la ruta, sin mapa (FEATURES.mapaCalles = false).
  if (!FEATURES.mapaCalles) {
    return <ProgresoRuta stops={stops} currentStopIndex={currentStopIndex} routeColor={routeColor} />;
  }

  // Sin internet o sin WebView (Expo Go) → visualización de lista
  if (isOffline || !WebViewNative) {
    return (
      <RouteVisualization
        stops={stops}
        currentStopIndex={currentStopIndex}
        routeColor={routeColor}
      />
    );
  }

  const currentStopName = stops[currentStopIndex]?.name ?? '';
  const destinationName = stops[stops.length - 1]?.name ?? '';

  return (
    <View style={styles.mapContainer}>
      <WebViewNative
        ref={webViewRef}
        style={styles.webView}
        source={{ html, baseUrl: 'https://unpkg.com' }}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        mixedContentMode="always"
        onLoad={() => setWebViewReady(true)}
        onError={() => setWebViewReady(false)}
        startInLoadingState={false}
        scrollEnabled
        bounces={false}
        accessible={true}
        accessibilityLabel={`Mapa de ruta. Próxima parada: ${currentStopName}. Destino: ${destinationName}. Total ${stops.length} paradas.`}
        accessibilityHint="Mapa interactivo con tu posición y las paradas de la ruta en tiempo real."
        accessibilityRole="image"
      />
    </View>
  );
};

// ── Estilos ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  mapContainer: {
    flex: 1,
  },
  webView: {
    flex: 1,
    backgroundColor: '#aad3df',
  },
  // Progreso de la ruta
  progRoot: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: SPACING.xl,
    paddingTop: 110,
  },
  progEtiqueta: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 1.5,
    color: '#333333',
  },
  progProxima: {
    fontSize: 40,
    fontWeight: '800',
    lineHeight: 46,
    marginTop: SPACING.xs,
  },
  progFaltan: {
    fontSize: 20,
    fontWeight: '600',
    color: '#111111',
    marginTop: SPACING.sm,
    marginBottom: SPACING.md,
  },
  progSiguiente: {
    fontSize: 20,
    color: '#333333',
    paddingVertical: 4,
  },
  progDestino: {
    fontSize: 20,
    fontWeight: '700',
    color: '#B00020',
    paddingVertical: 4,
  },
  // Offline / fallback
  vizRoot: {
    flex: 1,
    backgroundColor: '#F0F4FF',
  },
  vizContent: {
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
  },
  vizHeader: {
    ...TYPOGRAPHY.small,
    color: COLORS.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: SPACING.md,
  },
  vizRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    minHeight: 50,
  },
  vizTrack: {
    width: 24,
    alignItems: 'center',
  },
  vizDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: COLORS.primary,
    backgroundColor: '#FFFFFF',
    zIndex: 1,
  },
  vizLine: {
    width: 2,
    flex: 1,
    minHeight: 34,
    marginTop: 2,
  },
  vizName: {
    flex: 1,
    paddingLeft: SPACING.md,
    paddingBottom: SPACING.md,
    fontSize: 18,
    color: COLORS.text,
    paddingTop: 1,
  },
});

export default MapViewer;
