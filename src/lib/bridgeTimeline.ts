// Linha do tempo da ponte Serial: agrupa os intervalos do backend e calcula
// os intervalos entre blocos. Sem imports, para os testes carregarem direto.

export interface TimelineCount {
  bytes: number;
  forwarded: number;
  chunks: number;
  partial: number;
  stalled: number;
}

export interface TimelineBucket {
  start_ms: number;
  /** 0: A → B, 1: B → A. */
  sides: [TimelineCount, TimelineCount];
  fault: boolean;
}

export interface TimelineBar {
  start: number;
  end: number;
  bytes: [number, number];
  chunks: [number, number];
  partial: number;
  stalled: number;
  fault: boolean;
}

/** Período exibido, igual ao mantido pelo backend. */
export const TIMELINE_SPAN_MS = 60_000;

/**
 * Barras fixas de `groupMs` cobrindo o minuto que termina em `endMs`.
 * Intervalos fora do minuto são ignorados.
 */
export function timelineBars(buckets: readonly TimelineBucket[], endMs: number, groupMs: number): TimelineBar[] {
  const count = Math.max(1, Math.round(TIMELINE_SPAN_MS / groupMs));
  const last = endMs - (endMs % groupMs);
  const first = last - (count - 1) * groupMs;
  const bars: TimelineBar[] = Array.from({ length: count }, (_, index) => ({
    start: first + index * groupMs,
    end: first + (index + 1) * groupMs,
    bytes: [0, 0], chunks: [0, 0], partial: 0, stalled: 0, fault: false,
  }));
  for (const bucket of buckets) {
    const index = Math.floor((bucket.start_ms - first) / groupMs);
    const bar = bars[index];
    if (!bar) continue;
    for (const side of [0, 1] as const) {
      const value = bucket.sides[side];
      bar.bytes[side] += value.bytes;
      bar.chunks[side] += value.chunks;
      bar.partial += value.partial;
      bar.stalled += value.stalled;
    }
    bar.fault ||= bucket.fault;
  }
  return bars;
}

/**
 * Barra com tráfego mais próxima de `index`, até `radius` barras de distância
 * (barras de 100 ms têm 1–2 px; o alvo de clique precisa de tolerância).
 */
export function nearestActiveBar(bars: readonly TimelineBar[], index: number, radius: number): number | undefined {
  const active = (bar?: TimelineBar) => !!bar && (bar.chunks[0] > 0 || bar.chunks[1] > 0 || bar.fault);
  for (let distance = 0; distance <= radius; distance++) {
    if (active(bars[index + distance])) return index + distance;
    if (distance && active(bars[index - distance])) return index - distance;
  }
  return undefined;
}

export interface ChunkTiming {
  /** ms desde o bloco anterior (qualquer lado), quando ele ainda está na lista. */
  sinceLast?: number;
  /** Verdadeiro quando o bloco anterior veio do outro lado: `sinceLast` é o tempo de resposta. */
  response: boolean;
}

/**
 * Intervalos entre blocos consecutivos por sequência. Um salto na sequência
 * (blocos sobrescritos ou descartados) deixa o intervalo indefinido.
 */
export function chunkTimings(chunks: readonly { sequence: number; side: string; received_at_ms: number }[]) {
  const timings = new Map<number, ChunkTiming>();
  const ordered = [...chunks].sort((a, b) => a.sequence - b.sequence);
  ordered.forEach((chunk, index) => {
    const previous = ordered[index - 1];
    if (!previous || previous.sequence !== chunk.sequence - 1) {
      timings.set(chunk.sequence, { response: false });
      return;
    }
    timings.set(chunk.sequence, {
      sinceLast: Math.max(0, chunk.received_at_ms - previous.received_at_ms),
      response: previous.side !== chunk.side,
    });
  });
  return timings;
}
