// Apresentação do tráfego Spy / Bridge, independente de React.
// Cada bloco é uma leitura da porta, não uma mensagem completa: o texto é
// derivado dos bytes do próprio bloco, sem juntar blocos vizinhos.

export interface ChunkText {
  text: string;
  /** Havia sequência UTF-8 inválida no meio do bloco (marcada com U+FFFD). */
  invalid: boolean;
  /** O bloco termina no meio de um caractere UTF-8; o restante pode estar no próximo bloco. */
  incomplete: boolean;
}

const CONTROL = /[\u0000-\u001f\u007f]/g;
const NAMED: Record<string, string> = { "\r": "\\r", "\n": "\\n", "\t": "\\t", "\0": "\\0" };

function escapeControls(text: string): string {
  return text.replace(CONTROL, char => NAMED[char] ?? `\\x${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
}

/** Texto do bloco com caracteres de controle visíveis e marcação de UTF-8 inválido ou partido. */
export function chunkText(bytes: ArrayLike<number>): ChunkText {
  const buffer = Uint8Array.from(bytes);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text: string;
  try {
    text = decoder.decode(buffer, { stream: true });
  } catch {
    return { text: escapeControls(new TextDecoder("utf-8").decode(buffer)), invalid: true, incomplete: false };
  }
  try {
    text += decoder.decode();
    return { text: escapeControls(text), invalid: false, incomplete: false };
  } catch {
    return { text: escapeControls(text), invalid: false, incomplete: true };
  }
}

export interface StartPort { portName: string; baudRate: number }

/** Metadados de enumeração usados apenas como indício; nunca abrem a porta. */
export interface PortIdentity {
  port_name: string; product?: string; manufacturer?: string;
  /** Ponta de um par com0com, lida do ID do dispositivo no Windows. */
  virtual_pair?: { pair: number; end: "A" | "B" };
}

const VIRTUAL_HINT = /com0com|\bCNC[AB]\d+\b|virtual serial|serial port emulator/i;
const PAIR_END = /\bCNC([AB])(\d+)\b/i;

function described(port: PortIdentity): string {
  return `${port.product ?? ""} ${port.manufacturer ?? ""}`;
}

/** Há indício de que a porta é ponta de um par virtual (com0com e semelhantes). */
export function looksVirtual(port: PortIdentity | undefined): boolean {
  return port !== undefined && (port.virtual_pair !== undefined || VIRTUAL_HINT.test(described(port)));
}

/**
 * As duas portas são pontas opostas do mesmo par com0com (CNCA<n> e CNCB<n>).
 * Sem esse nome na enumeração não há como confirmar, e a resposta é false.
 */
export function sameVirtualPair(a: PortIdentity | undefined, b: PortIdentity | undefined): boolean {
  if (a?.virtual_pair && b?.virtual_pair) {
    return a.virtual_pair.pair === b.virtual_pair.pair && a.virtual_pair.end !== b.virtual_pair.end;
  }
  const left = a && PAIR_END.exec(described(a));
  const right = b && PAIR_END.exec(described(b));
  return Boolean(left && right && left[2] === right[2] && left[1].toUpperCase() !== right[1].toUpperCase());
}

export type StartBlocker =
  | { key: "bridge_waiting_status" | "bridge_serial_busy" | "bridge_same_port" | "bridge_virtual_loop" }
  | { key: "bridge_need_port" | "bridge_port_missing" | "bridge_invalid_baud"; side: "A" | "B" };

/** Primeiro motivo que impede iniciar a sessão, na ordem em que o usuário pode resolvê-los. */
export function startBlocker(options: {
  statusKnown: boolean; serialConnected: boolean; available: readonly string[]; a: StartPort; b: StartPort;
  /** Metadados das portas listadas, para recusar um laço entre as pontas de um mesmo par virtual. */
  ports?: readonly PortIdentity[];
}): StartBlocker | undefined {
  if (!options.statusKnown) return { key: "bridge_waiting_status" };
  if (options.serialConnected) return { key: "bridge_serial_busy" };
  for (const [side, port] of [["A", options.a], ["B", options.b]] as const) {
    if (!port.portName) return { key: "bridge_need_port", side };
    if (!options.available.includes(port.portName)) return { key: "bridge_port_missing", side };
  }
  if (options.a.portName === options.b.portName) return { key: "bridge_same_port" };
  const find = (name: string) => options.ports?.find(port => port.port_name === name);
  if (sameVirtualPair(find(options.a.portName), find(options.b.portName))) return { key: "bridge_virtual_loop" };
  for (const [side, port] of [["A", options.a], ["B", options.b]] as const) {
    if (!Number.isInteger(port.baudRate) || port.baudRate <= 0 || port.baudRate > 4294967295) {
      return { key: "bridge_invalid_baud", side };
    }
  }
  return undefined;
}
