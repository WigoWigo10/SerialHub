// Formatação dos eixos dos gráficos MQTT, independente de React e Recharts.

/** Número curto para o eixo Y: notação compacta para valores grandes, até 2 casas nos demais. */
export function formatAxisNumber(value: number, locale?: string): string {
  if (!Number.isFinite(value)) return '';
  const abs = Math.abs(value);
  if (abs >= 10000) return new Intl.NumberFormat(locale, { notation: 'compact', maximumSignificantDigits: 4 }).format(value);
  if (abs !== 0 && abs < 0.01) return new Intl.NumberFormat(locale, { maximumSignificantDigits: 3 }).format(value);
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
}

/** Horário HH:MM:SS em 24 h. */
export const formatClock = (ms: number): string =>
  new Date(ms).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * Marcas do eixo X em segundos inteiros e distintos, para que dois rótulos nunca
 * mostrem o mesmo horário. Intervalos menores que um segundo recebem só o fim.
 */
export function timeTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return [];
  const first = Math.ceil(min / 1000) * 1000;
  const last = Math.floor(max / 1000) * 1000;
  if (last < first) return [max];
  const seconds = (last - first) / 1000;
  const step = Math.max(1, Math.ceil(seconds / Math.max(1, count - 1))) * 1000;
  const ticks: number[] = [];
  for (let tick = first; tick <= last; tick += step) ticks.push(tick);
  return ticks;
}
