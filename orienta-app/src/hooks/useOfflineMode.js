import { useSelector } from 'react-redux';

export const useOfflineMode = () => {
  const isOffline = useSelector((s) => s.ui.isOffline);
  return { isOffline };
};
