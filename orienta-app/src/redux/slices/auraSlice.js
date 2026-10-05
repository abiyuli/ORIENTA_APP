import { createSlice } from '@reduxjs/toolkit';

// Estado de la geolocalización AURA (indoor + outdoor), alimentado por useAura.
const auraSlice = createSlice({
  name: 'aura',
  initialState: {
    esNativo: false,        // true = algoritmo real; false = mock (Expo Go)
    inicializado: false,
    permisosOk: null,       // null = no pedidos aún
    mapaCargado: false,
    opciones: null,         // { centros: [...] } para armar la selección
    estado: null,           // último EstadoAura completo
    modo: 'INACTIVO',       // atajo a estado.modo
    respuestaRuta: null,    // última RespuestaRuta
    ultimoEvento: null,     // último EventoAura
    error: null,
  },
  reducers: {
    setAuraListo(state, action) {
      const { esNativo, permisosOk, mapaCargado, opciones } = action.payload;
      state.esNativo = esNativo;
      state.permisosOk = permisosOk;
      state.mapaCargado = mapaCargado;
      state.opciones = opciones;
      state.inicializado = true;
      state.error = null;
    },
    setAuraEstado(state, action) {
      state.estado = action.payload;
      state.modo = action.payload?.modo ?? 'INACTIVO';
    },
    setAuraEvento(state, action) {
      state.ultimoEvento = action.payload;
    },
    setRespuestaRuta(state, action) {
      state.respuestaRuta = action.payload;
      if (action.payload && !action.payload.ok) {
        state.error = action.payload.detalle ?? action.payload.motivo;
      }
    },
    setAuraError(state, action) {
      state.error = action.payload;
    },
    resetAura(state) {
      state.inicializado = false;
      state.estado = null;
      state.modo = 'INACTIVO';
      state.respuestaRuta = null;
      state.ultimoEvento = null;
    },
  },
});

export const {
  setAuraListo,
  setAuraEstado,
  setAuraEvento,
  setRespuestaRuta,
  setAuraError,
  resetAura,
} = auraSlice.actions;
export default auraSlice.reducer;
