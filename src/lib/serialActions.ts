export interface SerialParameters {
  baud: number; data: number; stop: number; parity: string; flow: string;
}
export function createActionGate() {
  let busy = false;
  return async <T>(action: () => Promise<T>, pending: (value: boolean) => void): Promise<T | undefined> => {
    if (busy) return undefined;
    busy = true;
    try { pending(true); return await action(); }
    finally { busy = false; pending(false); }
  };
}
export const connectionAction = createActionGate();
export const recordingAction = createActionGate();
export const sendAction = createActionGate();

export function suggestSerialLogName(port: string | null, baud: number, now = new Date()): string {
  const portLabel = port?.split(/[/\\]/).pop()?.replace(/[^a-z0-9._-]+/gi, '-').slice(0, 48);
  const source = portLabel ? `${portLabel}_${baud}baud` : 'offline';
  const pad = (value: number, width = 2) => String(value).padStart(width, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}-${pad(now.getMilliseconds(), 3)}`;
  return `serial_${source}_${date}_${time}.log`;
}

export function prepareSerialText(text: string, ending: LineEnding): string {
  return text + (ending === 'LF' ? '\n' : ending === 'CRLF' ? '\r\n' : '');
}

export async function sendSerialText(content: string, send: (content: string) => Promise<number>): Promise<void> {
  const expected = new TextEncoder().encode(content).length;
  const accepted = await send(content);
  if (accepted !== expected) throw new Error(`${accepted}/${expected} bytes aceitos; envio incompleto, não reenviado automaticamente.`);
}

export type LineEnding = 'NONE' | 'LF' | 'CRLF';
export type HexParseResult = { ok: true; bytes: Uint8Array } | { ok: false; error: 'empty' | 'odd' | 'invalid'; token?: string };

/**
 * Converte texto HEX digitado em bytes. Aceita pares separados por espaço,
 * vírgula ou juntos ("0A FF", "0aff", "0x0A,0xFF"). Não interpreta texto:
 * qualquer caractere fora de [0-9a-f] rejeita o envio inteiro.
 */
export function parseHexBytes(text: string): HexParseResult {
  const tokens = text.split(/[\s,;]+/).filter(Boolean).map(token => token.replace(/^0x/i, ''));
  if (tokens.length === 0) return { ok: false, error: 'empty' };
  const bad = tokens.find(token => !/^[0-9a-f]*$/i.test(token));
  if (bad !== undefined) return { ok: false, error: 'invalid', token: bad };
  const digits = tokens.join('');
  if (digits.length === 0) return { ok: false, error: 'empty' };
  if (digits.length % 2 !== 0) return { ok: false, error: 'odd' };
  const bytes = new Uint8Array(digits.length / 2);
  for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(digits.slice(index * 2, index * 2 + 2), 16);
  return { ok: true, bytes };
}

export function lineEndingBytes(ending: LineEnding): number[] {
  return ending === 'LF' ? [0x0a] : ending === 'CRLF' ? [0x0d, 0x0a] : [];
}

export async function sendSerialBytes(bytes: Uint8Array, send: (content: number[]) => Promise<number>): Promise<void> {
  const accepted = await send(Array.from(bytes));
  if (accepted !== bytes.length) throw new Error(`${accepted}/${bytes.length} bytes aceitos; envio incompleto, não reenviado automaticamente.`);
}

/**
 * Prepara um JSON colado com várias linhas para o campo de uma linha: remove só
 * as quebras de linha e a indentação ao redor delas. Não faz parse/stringify,
 * então números grandes, "1.0", chaves repetidas e a ordem ficam intactos.
 * Retorna null quando não há nada a ajustar.
 */
export function flattenPastedJson(text: string): string | null {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed) || !/[\r\n]/.test(trimmed)) return null;
  return trimmed.replace(/[ \t]*\r?\n[ \t]*/g, '');
}

export async function toggleRecording(adapter: {
  active: () => boolean; choose: () => Promise<string | null>;
  start: (path: string) => Promise<unknown>; stop: () => Promise<unknown>;
}): Promise<'started' | 'stopped' | 'cancelled'> {
  if (adapter.active()) { await adapter.stop(); return 'stopped'; }
  const path = await adapter.choose();
  if (path === null) return 'cancelled';
  await adapter.start(path);
  return 'started';
}
