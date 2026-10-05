export const isValidStationName = (name) =>
  typeof name === 'string' && name.trim().length >= 2;

export const isValidCoords = (lat, lng) =>
  typeof lat === 'number' &&
  typeof lng === 'number' &&
  lat >= -90 && lat <= 90 &&
  lng >= -180 && lng <= 180;
