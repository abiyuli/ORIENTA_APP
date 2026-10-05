import { requireOptionalNativeModule } from 'expo';

/**
 * Módulo nativo AuraNativo, o null si no está compilado en esta app
 * (Expo Go, web, o un build que aún no incluye el módulo).
 * No usar directamente: pasar por src/services/aura/AuraService.js.
 */
const AuraNativo = requireOptionalNativeModule('AuraNativo');

export default AuraNativo;
