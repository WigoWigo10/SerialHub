// Cálculos da telemetria Serial do Painel, independentes de React.

export interface ByteSample { at: number; tx: number; rx: number }
export interface ByteRates { tx: number; rx: number }

/**
 * Taxa em bytes/s entre duas leituras dos contadores acumulados. Retorna null
 * quando não há intervalo válido; contadores zerados (nova sessão) não geram
 * taxa negativa: a nova leitura passa a ser a base.
 */
export function byteRates(previous: ByteSample | null, next: ByteSample): ByteRates | null {
  if (!previous) return null;
  const seconds = (next.at - previous.at) / 1000;
  if (!(seconds > 0)) return null;
  if (next.tx < previous.tx || next.rx < previous.rx) return null;
  return { tx: (next.tx - previous.tx) / seconds, rx: (next.rx - previous.rx) / seconds };
}

/** Duração HH:MM:SS; horas acima de 99 continuam crescendo. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const hh = Math.floor(total / 3600).toString().padStart(2, '0');
  const mm = Math.floor((total % 3600) / 60).toString().padStart(2, '0');
  const ss = (total % 60).toString().padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}
