import es from './es.json';

const translations = { es };
const locale = 'es';

export const t = (key, params = {}) => {
  if (typeof key !== 'string') return '';
  const value = key.split('.').reduce((obj, k) => obj?.[k], translations[locale]);
  if (!value) return key;
  return Object.entries(params).reduce(
    (str, [k, v]) => str.replace(`{{${k}}}`, v),
    value
  );
};
