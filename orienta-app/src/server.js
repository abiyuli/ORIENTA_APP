require('dotenv').config();
const express = require('express');
const axios   = require('axios');
const fs      = require('fs');
const path    = require('path');

const app  = express();
const PORT = process.env.PORT || 3000;
const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY || '';

// ── Middlewares ───────────────────────────────────────────────────────────────
app.use(express.json());

app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
  next();
});

// Log de peticiones
app.use((req, _res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// ── Base de datos local ───────────────────────────────────────────────────────
const datosPath = path.join(__dirname, 'data', 'metropolitano_lima.json');
let db = { paraderos: [], lineas: [] };

try {
  db = JSON.parse(fs.readFileSync(datosPath, 'utf-8'));
  console.log(`✓ ${db.paraderos.length} paraderos y ${db.lineas.length} líneas cargadas.`);
} catch (err) {
  console.error('⚠ No se pudo leer metropolitano_lima.json:', err.message);
}

// Índice para búsqueda O(1) por ID
const paraderoById = Object.fromEntries(db.paraderos.map((p) => [p.id, p]));

// ── Utilidades ────────────────────────────────────────────────────────────────

// Fórmula de Haversine — distancia en metros entre dos coords GPS
function haversine(lat1, lng1, lat2, lng2) {
  const R  = 6_371_000;
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lng2 - lng1) * Math.PI) / 180;
  const a  = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Valida que las coordenadas estén dentro de la región metropolitana de Lima
function coordsValidas(lat, lng) {
  return lat >= -12.5 && lat <= -11.5 && lng >= -77.5 && lng <= -76.5;
}

// Construye el tramo de paraderos hasta un destino (incluye extremos)
function tramoPorDestino(idDestino) {
  const linea = db.lineas[0]; // Ruta A
  const idx   = linea.paraderos_orden.indexOf(idDestino);
  if (idx === -1) return db.paraderos;
  return linea.paraderos_orden
    .slice(0, idx + 1)
    .map((id) => paraderoById[id])
    .filter(Boolean);
}

// ── Health check ──────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({
    status: 'OK',
    servicio: 'ORIENTA API',
    paraderos: db.paraderos.length,
    lineas: db.lineas.length,
    timestamp: new Date().toISOString(),
  });
});

// ── ENDPOINT 1: Todos los paraderos ──────────────────────────────────────────
app.get('/api/paraderos', (_req, res) => {
  res.json({ success: true, total: db.paraderos.length, paraderos: db.paraderos });
});

// ── ENDPOINT 3: Paradero más cercano + lista ordenada por distancia ───────────
// IMPORTANTE: debe estar ANTES de /:id para que Express no capture "cercanos" como ID
// GET /api/paraderos/cercanos?lat=-12.045&lng=-77.032&radio=800
app.get('/api/paraderos/cercanos', (req, res) => {
  const lat  = parseFloat(req.query.lat);
  const lng  = parseFloat(req.query.lng);
  const radio = parseFloat(req.query.radio) || 1000; // metros, default 1 km

  if (isNaN(lat) || isNaN(lng)) {
    return res.status(400).json({
      success: false,
      message: 'Se requieren los parámetros lat y lng (números decimales).',
    });
  }

  if (!coordsValidas(lat, lng)) {
    return res.status(400).json({
      success: false,
      message: 'Las coordenadas están fuera de la región de Lima Metropolitana.',
    });
  }

  // Calcula distancia real de cada paradero al punto dado
  const conDistancia = db.paraderos
    .map((p) => ({ ...p, distancia_m: Math.round(haversine(lat, lng, p.lat, p.lng)) }))
    .sort((a, b) => a.distancia_m - b.distancia_m);

  const dentroDelRadio = conDistancia.filter((p) => p.distancia_m <= radio);

  res.json({
    success: true,
    coordenadas_consulta: { lat, lng },
    radio_m: radio,
    estacion_sugerida: conDistancia[0],          // El más cercano siempre
    total_en_radio: dentroDelRadio.length,
    paraderos: dentroDelRadio,                   // Solo los que caen dentro del radio
  });
});

// ── ENDPOINT 2: Paradero por ID ───────────────────────────────────────────────
app.get('/api/paraderos/:id', (req, res) => {
  const paradero = paraderoById[req.params.id];
  if (!paradero) {
    return res.status(404).json({ success: false, message: 'Paradero no encontrado.' });
  }
  res.json({ success: true, paradero });
});

// ── ENDPOINT 4: Todas las líneas ──────────────────────────────────────────────
app.get('/api/lineas', (_req, res) => {
  res.json({ success: true, total: db.lineas.length, lineas: db.lineas });
});

// ── ENDPOINT 5: Detalle de una línea con paraderos completos ──────────────────
app.get('/api/lineas/:id', (req, res) => {
  const linea = db.lineas.find((l) => l.id === req.params.id);
  if (!linea) {
    return res.status(404).json({ success: false, message: 'Línea no encontrada.' });
  }
  const paraderos = linea.paraderos_orden
    .map((id) => paraderoById[id])
    .filter(Boolean);

  res.json({ success: true, linea: { ...linea, paraderos } });
});

// ── ENDPOINT 6: Próxima parada desde posición actual ─────────────────────────
// GET /api/navegacion/proxima-parada?lat=X&lng=Y&linea_id=REG_A&stop_actual=3
// Devuelve la parada actual en el recorrido y la siguiente
app.get('/api/navegacion/proxima-parada', (req, res) => {
  const lat       = parseFloat(req.query.lat);
  const lng       = parseFloat(req.query.lng);
  const lineaId   = req.query.linea_id || 'REG_A';
  const stopActual = parseInt(req.query.stop_actual ?? '0', 10);

  if (isNaN(lat) || isNaN(lng)) {
    return res.status(400).json({ success: false, message: 'Se requieren lat y lng.' });
  }

  const linea = db.lineas.find((l) => l.id === lineaId);
  if (!linea) {
    return res.status(404).json({ success: false, message: 'Línea no encontrada.' });
  }

  const paraderos = linea.paraderos_orden.map((id) => paraderoById[id]).filter(Boolean);

  // Busca la parada no-pasada más cercana al usuario
  const candidatas = paraderos
    .slice(stopActual)
    .map((p, i) => ({
      ...p,
      indice_ruta: stopActual + i,
      distancia_m: Math.round(haversine(lat, lng, p.lat, p.lng)),
    }))
    .sort((a, b) => a.distancia_m - b.distancia_m);

  const actual   = candidatas[0] ?? null;
  const siguienteIdx = actual ? actual.indice_ruta + 1 : null;
  const siguiente = siguienteIdx !== null ? paraderos[siguienteIdx] ?? null : null;
  const esDestino = siguiente === null;

  res.json({
    success: true,
    posicion_usuario: { lat, lng },
    parada_actual: actual,
    siguiente_parada: siguiente,
    es_destino_final: esDestino,
    paradas_restantes: actual ? paraderos.length - actual.indice_ruta - 1 : 0,
  });
});

// ── ENDPOINT 7: Calcular tiempo de viaje entre estaciones ─────────────────────
// GET /api/rutas/calcular-tiempo?origen=parada_central&destino=parada_uni
app.get('/api/rutas/calcular-tiempo', async (req, res) => {
  const origenId  = req.query.origen  || 'parada_central';
  const destinoId = req.query.destino || 'parada_naranjal';

  const origen  = paraderoById[origenId];
  const destino = paraderoById[destinoId];

  if (!origen || !destino) {
    return res.status(404).json({ success: false, message: 'Origen o destino no encontrado.' });
  }

  // Calcula el tramo entre los dos paraderos en orden de ruta
  const linea = db.lineas[0];
  const idxOrigen  = linea.paraderos_orden.indexOf(origenId);
  const idxDestino = linea.paraderos_orden.indexOf(destinoId);

  if (idxOrigen === -1 || idxDestino === -1 || idxOrigen >= idxDestino) {
    return res.status(400).json({
      success: false,
      message: 'El origen debe estar antes que el destino en la ruta.',
    });
  }

  const tramo = linea.paraderos_orden
    .slice(idxOrigen, idxDestino + 1)
    .map((id) => paraderoById[id])
    .filter(Boolean);

  // Distancia lineal acumulada por el tramo
  let distanciaTotal = 0;
  for (let i = 0; i < tramo.length - 1; i++) {
    distanciaTotal += haversine(tramo[i].lat, tramo[i].lng, tramo[i + 1].lat, tramo[i + 1].lng);
  }

  // Tiempo estimado: ~18 km/h promedio incluyendo paradas
  const duracionMin = Math.round((distanciaTotal / 1000 / 18) * 60);

  // Intenta Google Maps si hay API key
  const tieneApiKey = GOOGLE_MAPS_API_KEY && GOOGLE_MAPS_API_KEY !== 'TU_API_KEY_AQUI';

  if (tieneApiKey) {
    try {
      const url = `https://maps.googleapis.com/maps/api/directions/json` +
        `?origin=${origen.lat},${origen.lng}` +
        `&destination=${destino.lat},${destino.lng}` +
        `&mode=transit&key=${GOOGLE_MAPS_API_KEY}`;

      const { data } = await axios.get(url);

      if (data.status === 'OK') {
        const leg = data.routes[0].legs[0];
        return res.json({
          success: true,
          modo: 'google_maps_api',
          origen: origen.nombre,
          destino: destino.nombre,
          distancia: leg.distance.text,
          duracion: leg.duration.text,
          pasos: leg.steps.map((s) => ({
            instruccion: s.html_instructions.replace(/<[^>]*>?/gm, ''),
            distancia: s.distance.text,
            duracion: s.duration.text,
          })),
        });
      }
    } catch (err) {
      console.warn('Google Maps falló, usando cálculo local:', err.message);
    }
  }

  // Fallback local (sin API key o error de red)
  res.json({
    success: true,
    modo: 'calculo_local',
    origen: origen.nombre,
    destino: destino.nombre,
    distancia_km: parseFloat((distanciaTotal / 1000).toFixed(2)),
    duracion_estimada_minutos: duracionMin,
    total_paradas: tramo.length,
    paradas: tramo.map((p, i) => ({ orden: i + 1, nombre: p.nombre })),
  });
});

// ── Inicio del servidor ───────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log('==================================================');
  console.log(`🚀  ORIENTA API — puerto ${PORT}`);
  console.log(`🔎  Paradero más cercano : GET /api/paraderos/cercanos?lat=-12.05&lng=-77.03`);
  console.log(`📍  Próxima parada       : GET /api/navegacion/proxima-parada?lat=X&lng=Y`);
  console.log(`🗺   Calcular tiempo      : GET /api/rutas/calcular-tiempo?origen=parada_central&destino=parada_uni`);
  console.log(`💙  Health               : GET /health`);
  console.log('==================================================');
});
