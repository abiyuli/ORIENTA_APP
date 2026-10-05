// Sistema de archivos falso en memoria, con la misma forma que expo-file-system.
jest.mock('expo-file-system', () => {
  const archivos = new Map(); // ruta → texto
  const unir = (partes) => partes.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
  class File {
    constructor(...partes) { this.uri = unir(partes); this.name = this.uri.split('/').pop(); }
    get exists() { return archivos.has(this.uri); }
    get size() { return (archivos.get(this.uri) ?? '').length; }
    get lastModified() { return 0; }
    create() { archivos.set(this.uri, ''); }
    write(t, { append = false } = {}) { archivos.set(this.uri, (append ? archivos.get(this.uri) ?? '' : '') + t); }
    async text() { return archivos.get(this.uri) ?? ''; }
    delete() { archivos.delete(this.uri); }
  }
  class Directory {
    constructor(...partes) { this.uri = unir(partes); }
    get exists() { return true; }
    create() {}
    list() {
      return [...archivos.keys()]
        .filter((k) => k.startsWith(`${this.uri}/`) && !k.slice(this.uri.length + 1).includes('/'))
        .map((k) => new File(k));
    }
    createFile(nombre) { const f = new File(this, nombre); f.create(); return f; }
  }
  Directory.pickDirectoryAsync = async () => new Directory('descargas');
  return { File, Directory, Paths: { document: new Directory('doc') }, __archivos: archivos };
});

import RegistroCampo from '../RegistroCampo';

const leerEventos = async () => {
  const [actual] = RegistroCampo.listar();
  const texto = await RegistroCampo.leer(actual.nombre);
  return texto.trim().split('\n').map((l) => JSON.parse(l));
};

describe('RegistroCampo', () => {
  afterAll(() => RegistroCampo._detener());

  it('graba sesión, GPS sin duplicados, marcas y estado AURA muestreado en un archivo', async () => {
    RegistroCampo.iniciar({ gpsSimulado: true, auraNativo: false });
    const loc = { latitude: -12.02376, longitude: -77.04956, accuracy: 8.4, speed: 9.5, timestamp: 1000 };
    RegistroCampo.gps(loc);
    RegistroCampo.gps(loc); // la misma lectura llega a dos suscriptores
    RegistroCampo.gps({ ...loc, timestamp: 3000 });
    RegistroCampo.marca('bus_en_parada', { proxima: 'UNI' });
    const estado = {
      modo: 'INTERIOR',
      sensoresActivos: true,
      interior: { navegando: true, inercial: { x: 1.234, y: 5.678, pasos: 3 }, restanteM: 40.04 },
    };
    RegistroCampo.auraEstado(estado);
    RegistroCampo.auraEstado(estado); // < 1 s después: se ignora
    RegistroCampo.auraEvento({ evento: 'aviso', texto: 'Gira a la derecha', ruta: { puntos: [] } });

    const lista = RegistroCampo.listar();
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ actual: true });
    expect(lista[0].nombre).toMatch(/^orienta_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.jsonl$/);

    const r = await leerEventos();
    const tipos = r.map((e) => e.tipo);
    expect(tipos[0]).toBe('sesion');
    expect(r[0]).toMatchObject({ gpsSimulado: true, auraNativo: false });
    expect(tipos.filter((t) => t === 'gps')).toHaveLength(2);
    expect(tipos.filter((t) => t === 'aura_estado')).toHaveLength(1);
    expect(r.find((e) => e.tipo === 'marca')).toMatchObject({ etiqueta: 'bus_en_parada', proxima: 'UNI' });
    expect(r.find((e) => e.tipo === 'aura_estado')).toMatchObject({ x: 1.23, y: 5.68, pasos: 3, restanteM: 40 });
    // Un aviso común no arrastra la ruta completa.
    expect(r.find((e) => e.tipo === 'aura_evento').ruta).toBeUndefined();
    r.forEach((e) => expect(typeof e.t).toBe('number'));
  });

  it('exporta como .txt a la carpeta elegida y no borra el registro en curso', async () => {
    const [actual] = RegistroCampo.listar();
    expect(await RegistroCampo.exportar([actual.nombre])).toBe(1);
    const { __archivos } = require('expo-file-system');
    const copia = `descargas/${actual.nombre.replace('.jsonl', '.txt')}`;
    expect(__archivos.get(copia)).toBe(await RegistroCampo.leer(actual.nombre));
    expect(RegistroCampo.borrar(actual.nombre)).toBe(false);
  });

  it('nunca lanza aunque le pasen basura', () => {
    expect(() => {
      RegistroCampo.gps(null);
      RegistroCampo.auraEstado(undefined);
      RegistroCampo.auraEvento(null);
      RegistroCampo.error('x', undefined);
      RegistroCampo.anotar('circular', { a: (() => { const o = {}; o.o = o; return o; })() });
    }).not.toThrow();
  });
});
