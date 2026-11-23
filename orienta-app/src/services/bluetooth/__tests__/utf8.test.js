import { decodificarUtf8 } from '../utf8';

// Lo que entrega atob() para un texto UTF-8: un carácter por byte.
const comoAtob = (texto) => String.fromCharCode(...Buffer.from(texto, 'utf8'));

test('tildes y ñ del Pi llegan bien', () => {
  ['Estación Central', 'Peña', '{"t":"letrero","texto":"Embarque Norte 1 (Línea A)"}', 'Ñaña ü ¿?'].forEach((t) =>
    expect(decodificarUtf8(comoAtob(t))).toBe(t)
  );
});

test('ASCII y bytes inválidos no rompen nada', () => {
  expect(decodificarUtf8('HB:3:ts=1')).toBe('HB:3:ts=1');
  expect(decodificarUtf8('\xC3')).toBe('\xC3');
  expect(decodificarUtf8('')).toBe('');
});
