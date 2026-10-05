import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  setConnected,
  setDeviceInfo,
  setLatency,
  setBluetoothError,
} from '../redux/slices/bluetoothSlice';
import BluetoothService from '../services/bluetooth/BluetoothService';
import { FEATURES } from '../config/appConfig';

export const useBluetoothStatus = () => {
  const dispatch = useDispatch();
  const { isConnected, deviceName, latency, error } = useSelector((s) => s.bluetooth);

  useEffect(() => {
    // Dispositivo externo en pausa: no se busca ni se conecta nada.
    if (!FEATURES.dispositivoPi) return undefined;

    // Guardamos el interval fuera del async para que el cleanup de useEffect lo alcance
    let latencyInterval = null;

    const connectBluetooth = async () => {
      try {
        const device = await BluetoothService.scanAndConnect('ORIENTA');
        dispatch(setDeviceInfo({ id: device.id, name: device.name }));
        dispatch(setConnected(true));

        // Monitorear latencia cada 5 segundos mientras esté conectado
        latencyInterval = setInterval(async () => {
          const lat = await BluetoothService.measureLatency();
          if (lat !== null) dispatch(setLatency(lat));
        }, 5000);
      } catch (err) {
        dispatch(setBluetoothError(err.message));
        dispatch(setConnected(false));
      }
    };

    connectBluetooth();

    return () => {
      if (latencyInterval) clearInterval(latencyInterval);
      dispatch(setConnected(false));
    };
  }, [dispatch]);

  return { isConnected, deviceName, latency, error, habilitado: FEATURES.dispositivoPi };
};
