jest.mock('expo-file-system', () => {
  const archivos = new Map();
  const unir = (p) => p.map((x) => (typeof x === 'string' ? x : x.uri)).join('/');
  class File { constructor(...p) { this.uri = unir(p); this.name = this.uri.split('/').pop(); }
    get size() { return (archivos.get(this.uri) ?? '').length; } get lastModified() { return 0; }
    create() { archivos.set(this.uri, ''); } write(t, o = {}) { archivos.set(this.uri, (o.append ? archivos.get(this.uri) ?? '' : '') + t); }
    async text() { return archivos.get(this.uri) ?? ''; } delete() { archivos.delete(this.uri); } }
  class Directory { constructor(...p) { this.uri = unir(p); } get exists() { return true; } create() {}
    list() { return [...archivos.keys()].filter((k) => k.startsWith(this.uri + '/')).map((k) => new File(k)); } }
  return { File, Directory, Paths: { document: new Directory('doc') } };
});
jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'), useFocusEffect: (cb) => { require('react').useEffect(cb, []); } }));
import React from 'react';
import { render, fireEvent, act } from '@testing-library/react-native';
import RegistrosScreen from '../../screens/RegistrosScreen';
import MarcasDePrueba from '../../components/navigation/MarcasDePrueba';
import RegistroCampo from '../../services/registro/RegistroCampo';

afterAll(() => RegistroCampo._detener());

test('MarcasDePrueba marca y cuenta', async () => {
  jest.useFakeTimers();
  const s = render(<MarcasDePrueba bottom={100} contexto={{ proxima: 'UNI', lat: -12 }} />);
  fireEvent.press(s.getByLabelText(/bus está en una parada/));
  expect(s.getByText('✓ Marcado')).toBeTruthy();
  act(() => jest.advanceTimersByTime(2000));
  expect(s.getByText(/📍 Parada 1/)).toBeTruthy();
  fireEvent.press(s.getByLabelText(/algo falló/));
  jest.useRealTimers();
});

test('RegistrosScreen lista el registro en curso', () => {
  RegistroCampo.anotar('voz', { texto: 'hola' });
  const s = render(<RegistrosScreen navigation={{ goBack: jest.fn() }} />);
  expect(s.getByText(/en curso/)).toBeTruthy();
  expect(s.getByText('Registros de prueba')).toBeTruthy();
});
