import { useCallback, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { addFavorite, removeFavorite, loadFavorites } from '../redux/slices/favoritesSlice';
import { StorageService } from '../services/storage/StorageService';

export const FAVORITES_KEY = '@orienta:favorites';

/** Rutas favoritas guardadas en el teléfono (mismo formato que antes). */
export const useFavoritos = () => {
  const dispatch = useDispatch();
  const items = useSelector((s) => s.favorites.items);

  useEffect(() => {
    StorageService.get(FAVORITES_KEY).then((saved) => {
      if (saved?.length) dispatch(loadFavorites(saved));
    });
  }, [dispatch]);

  const es = useCallback((route) => items.some((f) => f.id === route.id), [items]);

  const agregar = useCallback(
    async (route, station) => {
      if (items.some((f) => f.id === route.id)) return;
      const nuevo = { id: route.id, route, station, savedAt: Date.now() };
      dispatch(addFavorite(nuevo));
      await StorageService.set(FAVORITES_KEY, [...items, nuevo]);
    },
    [dispatch, items]
  );

  const quitar = useCallback(
    async (id) => {
      dispatch(removeFavorite(id));
      await StorageService.set(FAVORITES_KEY, items.filter((f) => f.id !== id));
    },
    [dispatch, items]
  );

  return { items, es, agregar, quitar };
};
