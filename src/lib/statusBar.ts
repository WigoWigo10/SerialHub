import type { SerialParameters } from './serialActions';
import type { MqttSnapshot } from './mqttSession';

export type StatusTone = 'ok' | 'idle' | 'busy' | 'error';

export interface StatusItem {
  tone: StatusTone;
  /** Chave de tradução do rótulo principal. */
  label: string;
  /** Texto literal após o rótulo (porta, parâmetros, motivo do erro). */
  detail: string | null;
}

/** Parâmetros no formato usual de terminal: "115200 8N1", com "RTS/CTS" se houver controle de fluxo. */
export function serialFrame(params: SerialParameters): string {
  const parity = params.parity === 'Even' ? 'E' : params.parity === 'Odd' ? 'O' : 'N';
  const flow = params.flow === 'Hardware' ? ' RTS/CTS' : '';
  return `${params.baud} ${params.data}${parity}${params.stop}${flow}`;
}

export function describeSerial(state: {
  connected: boolean; activePort: string | null; params: SerialParameters; error: string | null;
  reconnecting?: { port_name: string; attempt: number } | null;
}): StatusItem {
  if (state.connected) {
    const port = state.activePort ?? '?';
    return { tone: 'ok', label: 'status_connected', detail: `${port} · ${serialFrame(state.params)}` };
  }
  if (state.reconnecting) {
    const { port_name, attempt } = state.reconnecting;
    return { tone: 'busy', label: 'status_reconnecting', detail: attempt > 0 ? `${port_name} · #${attempt}` : port_name };
  }
  // O backend informa o motivo quando a sessão termina por falha; não esconder.
  if (state.error) return { tone: 'error', label: 'status_serial_error', detail: state.error };
  return { tone: 'idle', label: 'status_ready', detail: null };
}

/** Estado do MQTT; null quando não há sessão para mostrar. */
export function describeMqtt(snapshot: MqttSnapshot): StatusItem | null {
  switch (snapshot.status) {
    case 'connected': return { tone: 'ok', label: 'status_mqtt_connected', detail: null };
    case 'connecting': return { tone: 'busy', label: 'status_mqtt_connecting', detail: null };
    case 'stopping': return { tone: 'busy', label: 'status_mqtt_stopping', detail: null };
    case 'timed_out': return { tone: 'error', label: 'status_mqtt_timed_out', detail: snapshot.error };
    case 'failed': return { tone: 'error', label: 'status_mqtt_failed', detail: snapshot.error };
    case 'disconnected': return snapshot.error ? { tone: 'error', label: 'status_mqtt_failed', detail: snapshot.error } : null;
    default: return null;
  }
}
