import React, { useState, useEffect, lazy, Suspense } from 'react';
import { View, ActivityIndicator } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Provider } from 'react-redux';
import { store } from '../redux/store';
import { StorageService } from '../services/storage/StorageService';
import { COLORS } from '../utils/constants';
import { linking } from './LinkingConfiguration';
import { FEATURES } from '../config/appConfig';

import HomeScreen        from '../screens/HomeScreen';
import OnboardingScreen  from '../screens/OnboardingScreen';
import LegalScreen, { legalAceptado } from '../screens/LegalScreen';
import SelectRouteScreen from '../screens/SelectRouteScreen';
import NavigationScreen  from '../screens/NavigationScreen';
import HistoryScreen     from '../screens/HistoryScreen';
import ElegirFavoritasScreen from '../screens/ElegirFavoritasScreen';
import RegistrosScreen   from '../screens/RegistrosScreen';
import PruebaInteriorScreen from '../screens/PruebaInteriorScreen';
import RegistroCampo     from '../services/registro/RegistroCampo';
import { GPS_SIMULADO }  from '../services/location/LocationService';
import AuraService       from '../services/aura/AuraService';

// ── Registro de pruebas de campo: arranca con la app ─────────────────────────
RegistroCampo.iniciar({ gpsSimulado: GPS_SIMULADO, auraNativo: AuraService.esNativo });
if (RegistroCampo.activo) {
  // Errores sin capturar: quedan en el registro antes de que la app se cierre.
  const manejadorPrevio = global.ErrorUtils?.getGlobalHandler?.();
  global.ErrorUtils?.setGlobalHandler?.((error, esFatal) => {
    RegistroCampo.error(esFatal ? 'fatal' : 'sin_capturar', error);
    RegistroCampo.guardarAhora();
    manejadorPrevio?.(error, esFatal);
  });
}

const ONBOARDING_KEY = '@orienta:onboarding_done';

const Stack = createNativeStackNavigator();

// BLETestScreen se importa de forma dinámica para que react-native-ble-plx
// no se incluya en el bundle de Expo Go (solo se carga si el usuario navega a esa pantalla).
const BLETestScreenLazy = lazy(() => import('../screens/BLETestScreen'));
const BLETestScreen = ({ ...props }) => (
  <Suspense fallback={<View style={{ flex: 1, backgroundColor: COLORS.background }} />}>
    <BLETestScreenLazy {...props} />
  </Suspense>
);

const Navigator = ({ initialRoute }) => (
  <Stack.Navigator
    initialRouteName={initialRoute}
    screenOptions={{ headerShown: false, animation: 'slide_from_right' }}
  >
    <Stack.Screen name="Legal"      component={LegalScreen} />
    <Stack.Screen name="Onboarding" component={OnboardingScreen} />
    <Stack.Screen name="Home"        component={HomeScreen} />
    <Stack.Screen name="SelectRoute" component={SelectRouteScreen} />
    <Stack.Screen name="Navigation"  component={NavigationScreen} />
    {FEATURES.historial && <Stack.Screen name="History" component={HistoryScreen} />}
    <Stack.Screen name="ElegirFavoritas" component={ElegirFavoritasScreen} />
    {FEATURES.registroCampo && <Stack.Screen name="Registros" component={RegistrosScreen} />}
    {FEATURES.registroCampo && <Stack.Screen name="PruebaInterior" component={PruebaInteriorScreen} />}
    {FEATURES.pruebaBLE && <Stack.Screen name="BLETest" component={BLETestScreen} />}
  </Stack.Navigator>
);

const RootNavigator = () => {
  const [initialRoute, setInitialRoute] = useState(null); // null = cargando

  useEffect(() => {
    // Primero la política de privacidad y los términos (al instalar o si cambian),
    // luego el tutorial (la primera vez) y después Inicio.
    Promise.all([legalAceptado(), StorageService.get(ONBOARDING_KEY)]).then(([legal, done]) => {
      setInitialRoute(!legal ? 'Legal' : done ? 'Home' : 'Onboarding');
    });
  }, []);

  if (!initialRoute) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.background }}>
        <ActivityIndicator color={COLORS.primary} size="large" />
      </View>
    );
  }

  return (
    <Provider store={store}>
      <NavigationContainer linking={linking}>
        <Navigator initialRoute={initialRoute} />
      </NavigationContainer>
    </Provider>
  );
};

export default RootNavigator;
