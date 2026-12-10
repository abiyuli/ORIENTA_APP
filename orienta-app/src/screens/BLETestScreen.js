import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  FlatList,
  AccessibilityInfo,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HapticsService } from '../services/haptics/HapticsService';
import { BLETestService, NUS_SERVICE_UUID, NUS_RX_UUID, NUS_TX_UUID, DEVICE_NAME } from '../services/bluetooth/BLETestService';
import { COLORS, SPACING, TYPOGRAPHY, BORDER_RADIUS } from '../utils/constants';
import { AudioFeedbackService } from '../services/audio/AudioFeedbackService';
import { parsearMensaje, interpretar, crearFiltroRepetidos, ORDENES } from '../services/vision/MensajesVision';

// ── Helpers ──────────────────────────────────────────────────────────────────
let _msgId = 0;
const mkMsg = (text, direction) => ({
  id: String(++_msgId),
  text,
  direction, // 'rx' | 'tx' | 'sys'
  time: new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
});

const RSSI_LABEL = (rssi) => {
  if (rssi === null) return '—';
  if (rssi >= -55) return `${rssi} dBm  (Excelente)`;
  if (rssi >= -70) return `${rssi} dBm  (Buena)`;
  if (rssi >= -80) return `${rssi} dBm  (Regular)`;
  return `${rssi} dBm  (Débil)`;
};

const PHASE_LABEL = {
  idle:          '⬤  Desconectado',
  scanning:      '◌  Escaneando...',
  connecting:    '◌  Conectando...',
  connected:     '⬤  Conectado',
  disconnecting: '◌  Desconectando...',
};

const PHASE_COLOR = {
  idle:          COLORS.textSecondary,
  scanning:      '#7A3C00',
  connecting:    '#7A3C00',
  connected:     COLORS.success ?? '#22AA66',
  disconnecting: '#7A3C00',
};

// ── Componente de mensaje ─────────────────────────────────────────────────────
const MsgRow = ({ item }) => {
  const isRx  = item.direction === 'rx';
  const isTx  = item.direction === 'tx';
  const isSys = item.direction === 'sys';

  return (
    <View
      style={[styles.msgRow, isRx && styles.msgRx, isTx && styles.msgTx, isSys && styles.msgSys]}
      accessible
      accessibilityRole="text"
      accessibilityLabel={`${isRx ? 'Recibido' : isTx ? 'Enviado' : 'Sistema'}: ${item.text}. ${item.time}`}
    >
      <Text style={styles.msgDir} accessible={false} importantForAccessibility="no">{isRx ? '← Pi' : isTx ? '→ App' : 'SYS'}</Text>
      <Text style={styles.msgText} selectable accessible={false} importantForAccessibility="no">{item.text}</Text>
      <Text style={styles.msgTime} accessible={false} importantForAccessibility="no">{item.time}</Text>
    </View>
  );
};

// ── Pantalla principal ────────────────────────────────────────────────────────
const BLETestScreen = ({ navigation }) => {
  // Pantalla del equipo: siempre en modo claro (sus estilos no tienen variante oscura y en
  // oscuro el texto gris quedaba a 1,8:1).
  const isDark = false;

  const [phase,    setPhase]    = useState('idle');
  const [device,   setDevice]   = useState(null);
  const [messages, setMessages] = useState([]);
  const [rssi,     setRssi]     = useState(null);
  const [latency,  setLatency]  = useState(null);
  const [input,    setInput]    = useState('');
  const [sending,  setSending]  = useState(false);

  const listRef      = useRef(null);
  const rssiInterval = useRef(null);
  const filtroVision = useRef(crearFiltroRepetidos()).current;

  const addMsg = useCallback((text, direction) => {
    setMessages((prev) => [...prev, mkMsg(text, direction)]);
  }, []);

  // Mensajes de visión del Pi (camino, letreros, personal ATU, podotáctil):
  // se dicen en voz alta. Latidos y ecos solo quedan en el registro.
  const alRecibir = useCallback(({ text, direction }) => {
    addMsg(text, direction);
    if (direction !== 'rx') return;
    const aviso = interpretar(parsearMensaje(text));
    if (!aviso || !filtroVision(aviso)) return;
    AudioFeedbackService.speak(aviso.texto, { critico: aviso.critico });
    if (aviso.vibracion) HapticsService[aviso.vibracion]?.();
  }, [addMsg, filtroVision]);


  const handleGoBack = useCallback(async () => {
    await HapticsService.light();
    navigation.goBack();
  }, [navigation]);

  // ── Limpieza al desmontar ────────────────────────────────────────────────
  useEffect(() => () => {
    clearInterval(rssiInterval.current);
    BLETestService.disconnect().catch(() => {});
  }, []);

  // ── Scroll al último mensaje ─────────────────────────────────────────────
  useEffect(() => {
    if (messages.length > 0) {
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 100);
    }
  }, [messages]);

  // ── ESCANEAR + CONECTAR ──────────────────────────────────────────────────
  const handleScan = useCallback(async () => {
    setPhase('scanning');
    setMessages([]);
    setRssi(null);
    setLatency(null);
    addMsg(`Buscando "${DEVICE_NAME}"...`, 'sys');
    AccessibilityInfo.announceForAccessibility(`Buscando dispositivo ${DEVICE_NAME}`);

    try {
      const found = await BLETestService.scan((d) => {
        addMsg(`Dispositivo encontrado: ${d.name} (${d.id})  RSSI ${d.rssi} dBm`, 'sys');
        setDevice(d);
      });

      setPhase('connecting');
      addMsg('Conectando...', 'sys');
      AccessibilityInfo.announceForAccessibility('Dispositivo encontrado. Conectando.');

      await BLETestService.connect(found, alRecibir);

      setPhase('connected');
      await HapticsService.heavy();
      addMsg('Conexión establecida.', 'sys');
      AccessibilityInfo.announceForAccessibility('Conexión BLE establecida con el Raspberry Pi.');

      // Medir RSSI cada 4 s
      rssiInterval.current = setInterval(async () => {
        const r = await BLETestService.measureRSSI();
        if (r !== null) setRssi(r);
      }, 4000);

      // Primera medición inmediata
      const r0 = await BLETestService.measureRSSI();
      if (r0 !== null) setRssi(r0);

    } catch (err) {
      setPhase('idle');
      await HapticsService.doublePulse();
      addMsg(`Error: ${err.message}`, 'sys');
      AccessibilityInfo.announceForAccessibility(`Error de conexión: ${err.message}`);
    }
  }, [addMsg, alRecibir]);

  // ── ÓRDENES DE VISIÓN (botones) ──────────────────────────────────────────
  const pedir = useCallback(async (orden, aviso) => {
    if (phase !== 'connected') return;
    await HapticsService.light();
    AudioFeedbackService.speak(aviso);
    addMsg(orden, 'tx');
    try {
      await BLETestService.send(orden);
    } catch (err) {
      addMsg(`Error al enviar: ${err.message}`, 'sys');
    }
  }, [phase, addMsg]);

  // ── ENVIAR MENSAJE ────────────────────────────────────────────────────────
  const handleSend = useCallback(async () => {
    const msg = input.trim();
    if (!msg || phase !== 'connected') return;

    setSending(true);
    setInput('');
    addMsg(msg, 'tx');
    await HapticsService.light();

    try {
      const lat = await BLETestService.send(msg);
      setLatency(lat);
    } catch (err) {
      addMsg(`Error al enviar: ${err.message}`, 'sys');
    } finally {
      setSending(false);
    }
  }, [input, phase, addMsg]);

  // ── DESCONECTAR ───────────────────────────────────────────────────────────
  const handleDisconnect = useCallback(async () => {
    setPhase('disconnecting');
    clearInterval(rssiInterval.current);
    await BLETestService.disconnect();
    setPhase('idle');
    setDevice(null);
    setRssi(null);
    setLatency(null);
    addMsg('Desconectado.', 'sys');
    await HapticsService.triple();
    AccessibilityInfo.announceForAccessibility('Desconectado del Raspberry Pi.');
  }, [addMsg]);

  // ── Colores ───────────────────────────────────────────────────────────────
  const bg       = isDark ? '#0A0A14' : '#F4F6FA';
  const cardBg   = isDark ? '#16162A' : '#FFFFFF';
  const textColor = isDark ? '#EEEEFF' : COLORS.text;
  const isConnected = phase === 'connected';

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: bg }]} edges={['top', 'bottom']}>

      {/* ── CABECERA ─────────────────────────────────────────────────────── */}
      <View style={[styles.header, { backgroundColor: cardBg }]}>
        <TouchableOpacity
          onPress={handleGoBack}
          style={styles.backBtn}
          accessible
          accessibilityLabel="Volver"
          accessibilityRole="button"
        >
          <Text style={[styles.backIcon, { color: COLORS.primary }]} accessible={false} importantForAccessibility="no">←</Text>
        </TouchableOpacity>

        <View
          style={styles.headerCenter}
          accessible
          accessibilityRole="header"
          accessibilityLabel={`Pantalla de prueba Bluetooth. Modo ${__DEV__ ? 'simulado' : 'real'}.`}
        >
          <Text style={[styles.title, { color: textColor }]} accessible={false} importantForAccessibility="no">Test BLE</Text>
          <Text style={[styles.modeBadge, { color: __DEV__ ? '#7A3C00' : COLORS.primary }]} accessible={false} importantForAccessibility="no">
            {__DEV__ ? 'MOCK' : 'REAL'}
          </Text>
        </View>

        <View style={styles.headerRight} />
      </View>

      {/* ── MÉTRICAS ─────────────────────────────────────────────────────── */}
      <View
        style={[styles.metrics, { backgroundColor: cardBg }]}
        accessible
        accessibilityLabel={`Estado: ${PHASE_LABEL[phase]}. RSSI: ${RSSI_LABEL(rssi)}. Latencia: ${latency !== null ? latency + ' ms' : 'sin datos'}.`}
        accessibilityRole="text"
      >
        <Text style={[styles.phaseText, { color: PHASE_COLOR[phase] }]} accessible={false} importantForAccessibility="no">
          {PHASE_LABEL[phase]}
        </Text>

        <View style={styles.metricsRow} accessible={false} importantForAccessibility="no-hide-descendants">
          <View style={styles.metricBox}>
            <Text style={styles.metricLabel}>SEÑAL</Text>
            <Text style={[styles.metricValue, { color: textColor }]}>{RSSI_LABEL(rssi)}</Text>
          </View>
          <View style={styles.metricBox}>
            <Text style={styles.metricLabel}>LATENCIA</Text>
            <Text style={[styles.metricValue, { color: textColor }]}>
              {latency !== null ? `${latency} ms` : '—'}
            </Text>
          </View>
        </View>

        {device && (
          <Text style={styles.deviceText} accessible={false} importantForAccessibility="no">
            {device.name}  ·  {device.id}
          </Text>
        )}
      </View>

      {/* ── UUIDS DE REFERENCIA ───────────────────────────────────────────── */}
      <View
        style={[styles.uuidBox, { backgroundColor: isDark ? '#1A1A2E' : '#EEF2FF' }]}
        accessible
        accessibilityLabel={`Identificadores Bluetooth. Servicio NUS: ${NUS_SERVICE_UUID}. TX: ${NUS_TX_UUID}. RX: ${NUS_RX_UUID}.`}
        accessibilityRole="text"
      >
        <Text style={styles.uuidTitle} accessible={false} importantForAccessibility="no">UUIDs NUS (Nordic UART Service)</Text>
        <Text style={styles.uuidRow} selectable accessible={false} importantForAccessibility="no">SVC  {NUS_SERVICE_UUID}</Text>
        <Text style={styles.uuidRow} selectable accessible={false} importantForAccessibility="no">TX   {NUS_TX_UUID}</Text>
        <Text style={styles.uuidRow} selectable accessible={false} importantForAccessibility="no">RX   {NUS_RX_UUID}</Text>
      </View>

      {/* ── LOG DE MENSAJES ───────────────────────────────────────────────── */}
      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <MsgRow item={item} />}
        style={styles.log}
        contentContainerStyle={styles.logContent}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <Text
            style={styles.logEmpty}
            accessible
            accessibilityLabel="Log vacío. Conecta el dispositivo Bluetooth para ver mensajes aquí."
            accessibilityRole="text"
          >
            El log aparecerá aquí al conectar.
          </Text>
        }
        accessibilityLabel="Log de mensajes BLE"
      />

      {/* ── ÓRDENES DE VISIÓN ─────────────────────────────────────────────── */}
      {isConnected && (
        <View style={[styles.inputRow, { backgroundColor: cardBg }]}>
          {[
            [ORDENES.LEER, 'Leer letrero', 'Leyendo letrero.'],
            [ORDENES.PERSONAL, '¿Personal ATU?', 'Buscando personal de la ATU.'],
            [ORDENES.ESTADO, 'Estado del camino', 'Revisando el camino.'],
          ].map(([orden, titulo, aviso]) => (
            <TouchableOpacity
              key={orden}
              style={[styles.sendBtn, { flex: 1, minHeight: 56 }]}
              onPress={() => pedir(orden, aviso)}
              accessibilityRole="button"
              accessibilityLabel={titulo}
            >
              <Text style={[styles.sendBtnText, { textAlign: 'center' }]}>{titulo}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* ── ENTRADA DE MENSAJE ────────────────────────────────────────────── */}
      {isConnected && (
        <View style={[styles.inputRow, { backgroundColor: cardBg }]}>
          <TextInput
            style={[styles.input, { color: textColor, borderColor: COLORS.border ?? '#DDD' }]}
            placeholder="Mensaje al Pi..."
            placeholderTextColor={COLORS.textSecondary}
            value={input}
            onChangeText={setInput}
            onSubmitEditing={handleSend}
            returnKeyType="send"
            editable={!sending}
            accessible
            accessibilityLabel="Campo de mensaje para enviar al Raspberry Pi"
            accessibilityHint="Escribe un texto y toca Enviar"
          />
          <TouchableOpacity
            style={[styles.sendBtn, (!input.trim() || sending) && styles.sendBtnDisabled]}
            onPress={handleSend}
            disabled={!input.trim() || sending}
            accessible
            accessibilityLabel="Enviar mensaje"
            accessibilityHint="Transmite el texto escrito al Raspberry Pi vía BLE"
            accessibilityRole="button"
            accessibilityState={{ disabled: !input.trim() || sending }}
          >
            <Text style={styles.sendBtnText}>{sending ? '...' : 'Enviar'}</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* ── ACCIONES PRINCIPALES ─────────────────────────────────────────── */}
      <View style={[styles.actions, { backgroundColor: cardBg }]}>
        {!isConnected ? (
          <TouchableOpacity
            style={[styles.actionBtn, styles.actionBtnPrimary,
              (phase === 'scanning' || phase === 'connecting') && styles.actionBtnDisabled]}
            onPress={handleScan}
            disabled={phase === 'scanning' || phase === 'connecting' || phase === 'disconnecting'}
            accessible
            accessibilityLabel="Escanear y conectar"
            accessibilityHint="Busca el dispositivo ORIENTA-PI y establece conexión BLE"
            accessibilityRole="button"
            accessibilityState={{ disabled: phase !== 'idle' }}
          >
            <Text style={styles.actionBtnText}>
              {phase === 'scanning'   ? 'Buscando...'   :
               phase === 'connecting' ? 'Conectando...' : 'Escanear y conectar'}
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[styles.actionBtn, styles.actionBtnDanger]}
            onPress={handleDisconnect}
            accessible
            accessibilityLabel="Desconectar"
            accessibilityHint="Cierra la conexión BLE con el Raspberry Pi"
            accessibilityRole="button"
          >
            <Text style={styles.actionBtnText}>Desconectar</Text>
          </TouchableOpacity>
        )}
      </View>

    </SafeAreaView>
  );
};

// ── Estilos ───────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  root: { flex: 1 },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0F0',
  },
  backBtn: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backIcon: { fontSize: 26, fontWeight: 'bold' },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: SPACING.sm,
  },
  title: { ...TYPOGRAPHY.subtitle, fontWeight: 'bold' },
  modeBadge: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 1,
    borderWidth: 1.5,
    borderColor: '#7A3C00',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    color: '#7A3C00',
  },
  headerRight: { width: 48 },

  // Métricas
  metrics: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    gap: SPACING.xs,
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0F0',
  },
  phaseText: {
    ...TYPOGRAPHY.body,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: SPACING.lg,
    marginTop: SPACING.xs,
  },
  metricBox: { gap: 2 },
  metricLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
    letterSpacing: 0.8,
  },
  metricValue: {
    ...TYPOGRAPHY.body,
    fontWeight: '600',
  },
  deviceText: {
    fontSize: 13,
    color: COLORS.textSecondary,
    fontFamily: 'monospace',
    marginTop: SPACING.xs,
  },

  // UUIDs
  uuidBox: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    gap: 3,
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0F0',
  },
  uuidTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSecondary,
    letterSpacing: 0.8,
    marginBottom: 2,
    textTransform: 'uppercase',
  },
  uuidRow: {
    fontSize: 11,
    fontFamily: 'monospace',
    color: COLORS.textSecondary,
    letterSpacing: 0.3,
  },

  // Log
  log: { flex: 1 },
  logContent: {
    padding: SPACING.md,
    gap: SPACING.xs,
    flexGrow: 1,
    justifyContent: 'flex-end',
  },
  logEmpty: {
    color: COLORS.textSecondary,
    textAlign: 'center',
    marginTop: SPACING.xl,
    ...TYPOGRAPHY.body,
  },
  msgRow: {
    borderRadius: BORDER_RADIUS.md,
    padding: SPACING.sm,
    gap: 3,
    maxWidth: '90%',
  },
  msgRx: {
    backgroundColor: '#E8F4FF',
    alignSelf: 'flex-start',
    borderLeftWidth: 3,
    borderLeftColor: '#0066CC',
  },
  msgTx: {
    backgroundColor: '#E8FFE8',
    alignSelf: 'flex-end',
    borderRightWidth: 3,
    borderRightColor: '#22AA66',
  },
  msgSys: {
    backgroundColor: '#F5F5F5',
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: '#E0E0E0',
  },
  msgDir: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSecondary,
    letterSpacing: 0.5,
  },
  msgText: {
    fontSize: 15,
    color: '#111',
    fontFamily: 'monospace',
  },
  msgTime: {
    fontSize: 11,
    color: COLORS.textSecondary,
    textAlign: 'right',
  },

  // Input
  inputRow: {
    flexDirection: 'row',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    gap: SPACING.sm,
    borderTopWidth: 1,
    borderTopColor: '#E0E0F0',
  },
  input: {
    flex: 1,
    borderWidth: 1.5,
    borderRadius: BORDER_RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    ...TYPOGRAPHY.body,
  },
  sendBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: BORDER_RADIUS.md,
    paddingHorizontal: SPACING.lg,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 80,
  },
  sendBtnDisabled: {
    backgroundColor: COLORS.textSecondary,
  },
  sendBtnText: {
    color: '#FFF',
    fontWeight: '700',
    fontSize: 16,
  },

  // Botones principales
  actions: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: '#E0E0F0',
  },
  actionBtn: {
    height: 60,
    borderRadius: BORDER_RADIUS.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnPrimary: { backgroundColor: COLORS.primary },
  actionBtnDanger:  { backgroundColor: '#CC2200' },
  actionBtnDisabled:{ backgroundColor: COLORS.textSecondary },
  actionBtnText: {
    color: '#FFF',
    fontWeight: 'bold',
    fontSize: 18,
  },
});

export default BLETestScreen;
