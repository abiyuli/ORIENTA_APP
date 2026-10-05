import { AccessibilityInfo, findNodeHandle } from 'react-native';

// Props de accesibilidad para botones y elementos interactivos.
// onAccessibilityTap confirma la acción en voz alta cuando TalkBack hace doble-tap.
export const useAccessibilityProps = (label, hint, role = 'button') => ({
  accessible: true,
  accessibilityLabel: label,
  accessibilityHint: hint,
  accessibilityRole: role,
  onAccessibilityTap: () => {
    AccessibilityInfo.announceForAccessibility(`${label}. ${hint ?? ''}`);
  },
});

// Alias para uso fuera de componentes (no es un hook real, no usa estado)
export const a11y = ({ label, hint, role = 'button' }) =>
  useAccessibilityProps(label, hint, role);

// Anuncia un mensaje genérico con TalkBack / VoiceOver
export const announce = (message) => {
  AccessibilityInfo.announceForAccessibility(message);
};

// Anuncia el nombre de la pantalla al navegar entre screens
export const announceScreenChange = (screenName) => {
  AccessibilityInfo.announceForAccessibility(`Navegando a ${screenName}`);
};

// Anuncia una alerta o mensaje de error importante
export const announceAlert = (message) => {
  AccessibilityInfo.announceForAccessibility(message);
};

// Mueve el foco de TalkBack a un elemento específico
export const focusElement = (ref) => {
  if (ref?.current) {
    const node = findNodeHandle(ref.current);
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
  }
};
