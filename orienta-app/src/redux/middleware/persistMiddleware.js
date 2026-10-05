import AsyncStorage from '@react-native-async-storage/async-storage';

const PERSIST_KEY = '@orienta:state';

export const persistMiddleware = (store) => (next) => (action) => {
  const result = next(action);
  const { gps, history } = store.getState();
  AsyncStorage.setItem(PERSIST_KEY, JSON.stringify({ gps, history })).catch(() => {});
  return result;
};
