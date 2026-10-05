const express = require('express');
const cors    = require('cors');
const path    = require('path');

const routes   = require('./data/routes.json');
const stations = require('./data/stations.json');

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// GET /api/routes — lista de rutas con sus paradas
app.get('/api/routes', (_req, res) => {
  res.json(routes);
});

// GET /api/routes/:id — una ruta con sus paradas completas (objetos, no IDs)
app.get('/api/routes/:id', (req, res) => {
  const route = routes.find(r => r.id === req.params.id);
  if (!route) return res.status(404).json({ error: 'Ruta no encontrada' });

  const stationsMap = Object.fromEntries(stations.map(s => [s.id, s]));
  const populated   = { ...route, stops: route.stops.map(sid => stationsMap[sid]).filter(Boolean) };
  res.json(populated);
});

// GET /api/stations — lista de todas las paradas
app.get('/api/stations', (_req, res) => {
  res.json(stations);
});

// GET /api/stations/nearest?lat=-12.046&lng=-77.074&limit=5
// Devuelve las N paradas más cercanas a las coordenadas dadas
app.get('/api/stations/nearest', (req, res) => {
  const lat   = parseFloat(req.query.lat);
  const lng   = parseFloat(req.query.lng);
  const limit = parseInt(req.query.limit) || 5;

  if (isNaN(lat) || isNaN(lng)) {
    return res.status(400).json({ error: 'Parámetros lat y lng requeridos' });
  }

  const withDistance = stations.map(s => ({
    ...s,
    distance: haversineMeters(lat, lng, s.latitude, s.longitude),
  }));

  withDistance.sort((a, b) => a.distance - b.distance);
  res.json(withDistance.slice(0, limit));
});

// Distancia Haversine en metros
function haversineMeters(lat1, lng1, lat2, lng2) {
  const R  = 6371000;
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lng2 - lng1) * Math.PI) / 180;
  const a  = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

app.listen(PORT, () => {
  console.log(`orienta-api corriendo en http://localhost:${PORT}`);
  console.log(`  Rutas:    ${routes.length}`);
  console.log(`  Paradas:  ${stations.length}`);
});
