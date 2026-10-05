const isDev = __DEV__;

export const logger = {
  info: (...args) => isDev && console.log('[ORIENTA]', ...args),
  warn: (...args) => isDev && console.warn('[ORIENTA]', ...args),
  error: (...args) => console.error('[ORIENTA]', ...args),
};
