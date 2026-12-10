import { FEATURES } from '../config/appConfig';

export const linking = {
  prefixes: ['orienta://'],
  config: {
    screens: {
      Home: 'home',
      SelectRoute: 'select-route',
      Navigation: 'navigation',
      ...(FEATURES.historial ? { History: 'history' } : {}),
    },
  },
};
