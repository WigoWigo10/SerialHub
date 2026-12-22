import { parseHexBytes, lineEndingBytes, prepareSerialText, type LineEnding } from './serialActions';
import { readChecksumChoice, withChecksum, type ChecksumChoice } from './checksum';

export const MACRO_LIMIT = 9;
export const MACRO_NAME_MAX = 32;
export const MACRO_CONTENT_MAX = 4096;
export const REPEAT_INTERVAL_MIN_MS = 100;
export const REPEAT_INTERVAL_MAX_MS = 3_600_000;
export const REPEAT_COUNT_MAX = 1000;

export interface SerialMacro {
  id: string;
  name: string;
  format: 'TXT' | 'HEX';
  content: string;
  lineEnding: LineEnding;
  /** Repetição opcional; sempre com limite de envios. */
  repeat: { intervalMs: number; count: number } | null;
  /** Checksum acrescentado aos bytes HEX, antes do fim de linha. Ausente em macros antigas. */
  checksum?: ChecksumChoice | null;
}

export type MacroPayload = { kind: 'text'; content: string } | { kind: 'bytes'; bytes: Uint8Array };
export type MacroError = 'name' | 'content' | 'hex' | 'checksum' | 'interval' | 'count';

/** Valida uma macro e devolve o primeiro problema, ou null. */
export function validateMacro(macro: SerialMacro): MacroError | null {
  const name = macro.name.trim();
  if (!name || name.length > MACRO_NAME_MAX) return 'name';
  if (!macro.content || macro.content.length > MACRO_CONTENT_MAX) return 'content';
  if (macro.format === 'HEX' && !parseHexBytes(macro.content).ok) return 'hex';
  if (macro.checksum && macro.format !== 'HEX') return 'checksum';
  if (macro.repeat) {
    const { intervalMs, count } = macro.repeat;
    if (!Number.isInteger(intervalMs) || intervalMs < REPEAT_INTERVAL_MIN_MS || intervalMs > REPEAT_INTERVAL_MAX_MS) return 'interval';
    if (!Number.isInteger(count) || count < 1 || count > REPEAT_COUNT_MAX) return 'count';
  }
  return null;
}

/** Conteúdo exato a enviar; null se a macro for inválida. */
export function macroPayload(macro: SerialMacro): MacroPayload | null {
  if (validateMacro(macro)) return null;
  if (macro.format === 'TXT') return { kind: 'text', content: prepareSerialText(macro.content, macro.lineEnding) };
  const parsed = parseHexBytes(macro.content);
  if (!parsed.ok) return null;
  return { kind: 'bytes', bytes: new Uint8Array([...withChecksum(parsed.bytes, macro.checksum ?? null), ...lineEndingBytes(macro.lineEnding)]) };
}

/** Bytes que a macro envia por disparo (UTF-8 para TXT). */
export function macroByteCount(macro: SerialMacro): number | null {
  const payload = macroPayload(macro);
  if (!payload) return null;
  return payload.kind === 'bytes' ? payload.bytes.length : new TextEncoder().encode(payload.content).length;
}

/**
 * Lê macros persistidas (dado externo): descarta entradas malformadas ou
 * inválidas em vez de confiar no formato, e respeita o limite de 9.
 */
export function sanitizeMacros(value: unknown): SerialMacro[] {
  if (!Array.isArray(value)) return [];
  const result: SerialMacro[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const repeat = raw.repeat && typeof raw.repeat === 'object' ? raw.repeat as Record<string, unknown> : null;
    const checksum = readChecksumChoice(raw.checksum);
    if (checksum === undefined) continue;
    const macro: SerialMacro = {
      id: typeof raw.id === 'string' && raw.id ? raw.id : '',
      name: typeof raw.name === 'string' ? raw.name : '',
      format: raw.format === 'HEX' ? 'HEX' : raw.format === 'TXT' ? 'TXT' : ('' as 'TXT'),
      content: typeof raw.content === 'string' ? raw.content : '',
      lineEnding: raw.lineEnding === 'NONE' || raw.lineEnding === 'LF' || raw.lineEnding === 'CRLF' ? raw.lineEnding : ('' as LineEnding),
      repeat: repeat ? { intervalMs: Number(repeat.intervalMs), count: Number(repeat.count) } : null,
      ...(checksum ? { checksum } : {}),
    };
    if (!macro.id || ids.has(macro.id) || !macro.format || !macro.lineEnding || validateMacro(macro)) continue;
    ids.add(macro.id);
    result.push(macro);
    if (result.length === MACRO_LIMIT) break;
  }
  return result;
}

/**
 * Executa uma macro, repetindo se configurado. Cada envio espera o anterior;
 * para no primeiro erro, ao cancelar ou ao atingir o limite. Retorna quantos
 * envios foram confirmados.
 */
export async function runMacro(macro: SerialMacro, options: {
  send: (payload: MacroPayload) => Promise<void>;
  cancelled: () => boolean;
  wait: (ms: number) => Promise<void>;
  progress?: (sent: number, total: number) => void;
}): Promise<number> {
  const payload = macroPayload(macro);
  if (!payload) throw new Error('macro inválida');
  const total = macro.repeat?.count ?? 1;
  let sent = 0;
  while (sent < total && !options.cancelled()) {
    if (sent > 0) {
      await options.wait(macro.repeat!.intervalMs);
      if (options.cancelled()) break;
    }
    await options.send(payload);
    sent++;
    options.progress?.(sent, total);
  }
  return sent;
}
