import { useEffect } from 'react';
import * as Network from 'expo-network';
import { useDispatch } from 'react-redux';
import { setOffline } from '../redux/slices/uiSlice';
import { APP_CONFIG } from '../config/appConfig';

export const useNetworkState = () => {
  const dispatch = useDispatch();

  useEffect(() => {
    const check = async () => {
      const state = await Network.getNetworkStateAsync();
      dispatch(setOffline(!state.isInternetReachable));
    };
    check();
    const id = setInterval(check, APP_CONFIG.network.pollIntervalMs);
    return () => clearInterval(id);
  }, [dispatch]);
};
