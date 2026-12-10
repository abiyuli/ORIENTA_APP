// Política de privacidad y términos de servicio de ORIENTA.
// Se muestran al abrir la app por primera vez (LegalScreen) y se pueden releer desde
// Inicio → "Privacidad y términos". Si cambia el contenido, subir LEGAL_VERSION: la app
// volverá a pedir la aceptación.
//
// IMPORTANTE: el texto describe lo que la app HACE hoy (revisado el 10/12/2026). Si se
// agrega algo que envíe datos por internet, analítica, publicidad o que guarde imágenes,
// hay que actualizar este texto antes de publicar.

export const LEGAL_VERSION = '1';
export const LEGAL_FECHA = '10 de diciembre de 2026';
export const LEGAL_KEY = '@orienta:legal_aceptado';

// Correo de contacto que se muestra en la política. COMPLETAR antes de publicar
// (vacío = no se muestra la línea de contacto).
export const CONTACTO = 'orienta.metro@gmail.com'; // PROVISIONAL (correo de prueba): cambiar por el real antes de publicar

export const RESUMEN = [
  'ORIENTA es un proyecto académico, gratuito y sin publicidad, hecho por estudiantes de la PUCP. No es una app de la ATU ni del Metropolitano.',
  'Usa tu ubicación, los sensores de movimiento del celular y el Bluetooth solo para guiarte. Durante un viaje sigue usando la ubicación con la pantalla apagada, y lo verás en una notificación.',
  'Tus datos se quedan en tu celular. ORIENTA no te pide cuenta, no envía tu ubicación por internet y no comparte ni vende tus datos.',
  'La cámara ORIENTA, si la usas, analiza las imágenes dentro del dispositivo y solo le envía al celular lo que detectó, por ejemplo el texto de un letrero. No envía imágenes.',
  'ORIENTA es una ayuda y puede equivocarse. No reemplaza tu bastón, tu perro guía ni la ayuda del personal. Ante cualquier duda, pide ayuda.',
];

export const RESUMEN_VOZ =
  'Antes de empezar. ' + RESUMEN.join(' ') +
  ' Si estás de acuerdo con la política de privacidad y los términos de servicio, toca Acepto y continuar.';

const contacto = () =>
  CONTACTO
    ? `Para cualquier consulta o para ejercer tus derechos, escríbenos a ${CONTACTO}.`
    : 'Para cualquier consulta o para ejercer tus derechos, comunícate con el equipo del proyecto ORIENTA (Grupo Aura, PUCP).';

/** Secciones: { titulo, parrafos[] }. */
export const POLITICA = () => [
  {
    titulo: 'Quiénes somos',
    parrafos: [
      'ORIENTA es una aplicación de navegación asistida para personas con discapacidad visual que usan el Metropolitano de Lima. La desarrolla el Grupo Aura, un equipo de estudiantes de Ingeniería Biomédica de la Pontificia Universidad Católica del Perú (PUCP), como proyecto académico sin fines de lucro.',
      'ORIENTA no pertenece a la Autoridad de Transporte Urbano para Lima y Callao (ATU) ni al Metropolitano, y no habla en su nombre.',
    ],
  },
  {
    titulo: 'Qué datos usa la app y para qué',
    parrafos: [
      'Ubicación (GPS): para encontrar la estación más cercana, seguir tu viaje y avisarte antes de tu parada. Mientras hay un viaje activo, la app sigue usando la ubicación aunque la pantalla esté apagada. En ese momento verás una notificación permanente, que desaparece al terminar el viaje.',
      'Sensores de movimiento (pasos, brújula y, si tu celular lo tiene, el barómetro): para estimar por dónde caminas dentro de la estación, donde el GPS no funciona bien.',
      'Bluetooth: para conectarse con la cámara ORIENTA, un dispositivo opcional que se lleva en el pecho. Solo se conecta con ese dispositivo.',
      'Vibración, notificaciones y voz: para darte las indicaciones. La voz usa el sistema de lectura de texto que ya tiene tu celular.',
      'La app no usa el micrófono ni la cámara del celular, no lee tus contactos ni tus archivos, y no te pide nombre, correo ni ninguna cuenta.',
    ],
  },
  {
    titulo: 'Dónde se guardan tus datos',
    parrafos: [
      'Todo se guarda solo en tu celular: tus rutas favoritas, la última ubicación conocida (para responder más rápido al abrir la app), el ajuste de tu largo de paso y que ya aceptaste esta política.',
      'ORIENTA no envía tu ubicación ni ningún otro dato personal por internet. No tiene servidores que reciban tus datos, no usa herramientas de analítica ni de publicidad, y no comparte ni vende datos a nadie.',
      'La app funciona sin internet.',
    ],
  },
  {
    titulo: 'La cámara ORIENTA',
    parrafos: [
      'Si usas la cámara ORIENTA, esta analiza las imágenes dentro del propio dispositivo para detectar obstáculos, el borde del andén, al personal de la ATU y leer letreros. Al celular solo le envía el resultado, por ejemplo «letrero: Embarque Norte 2». No envía imágenes al celular ni a internet.',
      'La cámara puede captar a otras personas en la estación, pero no las identifica: solo detecta que hay una persona o un obstáculo.',
    ],
  },
  {
    titulo: 'Tus derechos',
    parrafos: [
      'De acuerdo con la Ley N.° 29733, Ley de Protección de Datos Personales del Perú, tienes derecho a acceder a tus datos, corregirlos, cancelarlos y oponerte a su uso.',
      'Como tus datos solo están en tu celular, puedes borrarlos cuando quieras: en Ajustes del celular → Aplicaciones → ORIENTA → Almacenamiento → Borrar datos, o desinstalando la app. También puedes quitar los permisos de ubicación, Bluetooth o actividad física desde los Ajustes del celular, aunque sin ellos la guía no funciona bien.',
      contacto(),
    ],
  },
  {
    titulo: 'Cambios en esta política',
    parrafos: [
      `Versión ${LEGAL_VERSION}, del ${LEGAL_FECHA}. Si la cambiamos, la app te la mostrará de nuevo y te pedirá aceptarla antes de seguir.`,
    ],
  },
];

export const TERMINOS = () => [
  {
    titulo: 'Qué es ORIENTA',
    parrafos: [
      'ORIENTA es un prototipo académico, gratuito, que te da indicaciones por voz y vibración para moverte en el Metropolitano de Lima y dentro de sus estaciones. Se ofrece tal como está, en fase de pruebas.',
    ],
  },
  {
    titulo: 'Es una ayuda, no un reemplazo',
    parrafos: [
      'ORIENTA no reemplaza tu bastón, tu perro guía, tu entrenamiento en orientación y movilidad ni la ayuda del personal de la estación. Úsala junto con ellos.',
      'Las indicaciones pueden fallar o llegar tarde. Esto puede pasar por la señal del GPS, por los sensores del celular, por mapas que no están completos o por cambios en las rutas, horarios y estaciones del Metropolitano. Ante cualquier duda, detente en un lugar seguro y pide ayuda al personal.',
      'Sigue siempre las indicaciones del personal de la ATU y las normas del Metropolitano. Ten especial cuidado cerca del borde del andén y al subir o bajar del bus.',
    ],
  },
  {
    titulo: 'Responsabilidad',
    parrafos: [
      'Tú decides cómo y cuándo usar ORIENTA. El equipo del proyecto no garantiza que la información sea siempre exacta ni que la app funcione sin interrupciones. En la medida que lo permita la ley peruana, no se hace responsable por daños derivados de usarla.',
      'No uses la app de una forma que ponga en riesgo tu seguridad o la de otras personas.',
    ],
  },
  {
    titulo: 'Información del Metropolitano',
    parrafos: [
      'Las rutas, estaciones y horarios se basan en información pública del Metropolitano y en mediciones propias del equipo. Pueden no estar actualizados. ORIENTA no es un servicio oficial de la ATU.',
    ],
  },
  {
    titulo: 'Otros',
    parrafos: [
      'Al usar ORIENTA aceptas también su política de privacidad. Estos términos se rigen por las leyes del Perú.',
      `Versión ${LEGAL_VERSION}, del ${LEGAL_FECHA}. Si los cambiamos, la app te los mostrará de nuevo.`,
    ],
  },
];

export default { LEGAL_VERSION, LEGAL_FECHA, LEGAL_KEY, CONTACTO, RESUMEN, RESUMEN_VOZ, POLITICA, TERMINOS };
