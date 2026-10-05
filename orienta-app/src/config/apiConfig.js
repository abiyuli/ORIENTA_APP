export const API_CONFIG = {
  baseURL: process.env.API_BASE_URL || 'http://localhost:3000/api',
  timeoutMs: 10000,
  endpoints: {
    nearestStation: '/routes',
    routes: '/routes',
    stations: '/stations',
  },
};
