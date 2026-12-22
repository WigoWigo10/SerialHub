import type { MqttSnapshot } from './mqttSession';

/** Telas da barra de atividades, na ordem dos atalhos Ctrl+1..6. */
export const ACTIVITY_ORDER = ['SERIAL', 'MQTT', 'BLUETOOTH', 'SPY', 'DASHBOARD', 'SETTINGS'] as const;
export type Activity = typeof ACTIVITY_ORDER[number];

/** Telas cuja barra lateral é recolhida/mostrada ao clicar de novo no ícone ativo. */
export const MODES_WITH_SIDEBAR: readonly Activity[] = ['SERIAL', 'BLUETOOTH', 'SPY'];

export function isActivity(value: unknown): value is Activity {
  return typeof value === 'string' && (ACTIVITY_ORDER as readonly string[]).includes(value);
}

/** Tela restaurada ao abrir o app: Configurações e valores desconhecidos voltam ao Monitor Serial. */
export function restorableActivity(value: unknown): Activity {
  return isActivity(value) && value !== 'SETTINGS' ? value : 'SERIAL';
}

/** Atalho Ctrl+1..6 → tela; null para outras teclas ou modificadores. */
export function shortcutActivity(event: { key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }): Activity | null {
  if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return null;
  const index = Number(event.key) - 1;
  return Number.isInteger(index) && index >= 0 && index < ACTIVITY_ORDER.length ? ACTIVITY_ORDER[index] : null;
}

export type IndicatorTone = 'ok' | 'busy' | 'error' | 'recording';
export interface Indicator { tone: IndicatorTone; /** Chave de tradução. */ label: string; detail: string | null }

export function serialIndicator(state: { connected: boolean; activePort: string | null; recording: boolean; error: string | null; reconnecting?: { port_name: string } | null }): Indicator | null {
  if (state.connected) {
    return state.recording
      ? { tone: 'recording', label: 'indicator_recording', detail: state.activePort }
      : { tone: 'ok', label: 'indicator_connected', detail: state.activePort };
  }
  if (state.reconnecting) return { tone: 'busy', label: 'indicator_reconnecting', detail: state.reconnecting.port_name };
  return state.error ? { tone: 'error', label: 'indicator_error', detail: state.error } : null;
}

export function mqttIndicator(snapshot: MqttSnapshot): Indicator | null {
  switch (snapshot.status) {
    case 'connected': return { tone: 'ok', label: 'indicator_connected', detail: null };
    case 'connecting': case 'stopping': return { tone: 'busy', label: 'indicator_busy', detail: null };
    case 'failed': case 'timed_out': return { tone: 'error', label: 'indicator_error', detail: snapshot.error };
    case 'disconnected': return snapshot.error ? { tone: 'error', label: 'indicator_error', detail: snapshot.error } : null;
    default: return null;
  }
}

export function bluetoothIndicator(state: { device: string | null; error: string | null }): Indicator | null {
  if (state.device !== null) return { tone: 'ok', label: 'indicator_connected', detail: state.device };
  return state.error ? { tone: 'error', label: 'indicator_error', detail: state.error } : null;
}

export function bridgeIndicator(state: { running: boolean; ports: string | null; fault: string | null; recording: boolean }): Indicator | null {
  if (state.fault) return { tone: 'error', label: 'indicator_error', detail: state.fault };
  if (!state.running) return null;
  return state.recording
    ? { tone: 'recording', label: 'indicator_recording', detail: state.ports }
    : { tone: 'ok', label: 'indicator_running', detail: state.ports };
}
