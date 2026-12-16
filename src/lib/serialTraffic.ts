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

export type StartBlocker =
  | { key: "bridge_waiting_status" | "bridge_serial_busy" | "bridge_same_port" }
  | { key: "bridge_need_port" | "bridge_port_missing" | "bridge_invalid_baud"; side: "A" | "B" };

/** Primeiro motivo que impede iniciar a sessão, na ordem em que o usuário pode resolvê-los. */
export function startBlocker(options: {
  statusKnown: boolean; serialConnected: boolean; available: readonly string[]; a: StartPort; b: StartPort;
}): StartBlocker | undefined {
  if (!options.statusKnown) return { key: "bridge_waiting_status" };
  if (options.serialConnected) return { key: "bridge_serial_busy" };
  for (const [side, port] of [["A", options.a], ["B", options.b]] as const) {
    if (!port.portName) return { key: "bridge_need_port", side };
    if (!options.available.includes(port.portName)) return { key: "bridge_port_missing", side };
  }
  if (options.a.portName === options.b.portName) return { key: "bridge_same_port" };
  for (const [side, port] of [["A", options.a], ["B", options.b]] as const) {
    if (!Number.isInteger(port.baudRate) || port.baudRate <= 0 || port.baudRate > 4294967295) {
      return { key: "bridge_invalid_baud", side };
    }
  }
  return undefined;
}
