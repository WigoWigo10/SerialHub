/**
 * Checksums e CRCs de uso comum em protocolos Serial. Cada algoritmo devolve um
 * inteiro sem sinal; `checksumBytes` o converte na ordem de bytes do protocolo.
 * Parâmetros conforme o catálogo "CRC RevEng"; valores de referência sobre
 * "123456789" estão nos testes.
 */
export const CHECKSUM_IDS = [
  "sum8", "xor8", "lrc", "crc8", "crc8-maxim", "crc16-modbus", "crc16-ccitt-false", "crc16-xmodem", "crc32",
] as const;
export type ChecksumId = typeof CHECKSUM_IDS[number];

export interface ChecksumChoice {
  algorithm: ChecksumId;
  /** Inverte a ordem de bytes padrão do algoritmo. */
  swap: boolean;
}

interface Algorithm {
  label: string;
  /** Tamanho do resultado em bytes. */
  width: 1 | 2 | 4;
  /** Ordem padrão no quadro: Modbus envia o byte baixo primeiro. */
  littleEndian: boolean;
  compute: (bytes: Uint8Array) => number;
}

function crc(bytes: Uint8Array, bits: 8 | 16 | 32, poly: number, init: number, reflect: boolean, xorOut: number): number {
  const top = 2 ** (bits - 1);
  const mask = 2 ** bits - 1;
  let value = init;
  if (reflect) {
    // Algoritmo refletido: desloca para a direita com o polinômio invertido.
    let reversed = 0;
    for (let bit = 0; bit < bits; bit++) if (poly & (2 ** bit)) reversed += 2 ** (bits - 1 - bit);
    for (const byte of bytes) {
      value = (value ^ byte) >>> 0;
      for (let bit = 0; bit < 8; bit++) value = value & 1 ? ((value >>> 1) ^ reversed) >>> 0 : value >>> 1;
    }
  } else {
    for (const byte of bytes) {
      value = (value ^ (byte * 2 ** (bits - 8))) % (mask + 1);
      for (let bit = 0; bit < 8; bit++) {
        const high = value >= top;
        value = (value * 2) % (mask + 1);
        if (high) value = (value ^ poly) >>> 0;
      }
    }
  }
  return ((value ^ xorOut) >>> 0) % (mask + 1);
}

export const CHECKSUMS: Record<ChecksumId, Algorithm> = {
  "sum8": { label: "SUM-8", width: 1, littleEndian: false, compute: bytes => bytes.reduce((sum, byte) => (sum + byte) & 0xff, 0) },
  "xor8": { label: "XOR-8", width: 1, littleEndian: false, compute: bytes => bytes.reduce((acc, byte) => acc ^ byte, 0) },
  // LRC do Modbus ASCII: complemento de 2 da soma de 8 bits.
  "lrc": { label: "LRC (Modbus)", width: 1, littleEndian: false, compute: bytes => (-bytes.reduce((sum, byte) => sum + byte, 0)) & 0xff },
  "crc8": { label: "CRC-8", width: 1, littleEndian: false, compute: bytes => crc(bytes, 8, 0x07, 0x00, false, 0x00) },
  "crc8-maxim": { label: "CRC-8/MAXIM", width: 1, littleEndian: false, compute: bytes => crc(bytes, 8, 0x31, 0x00, true, 0x00) },
  "crc16-modbus": { label: "CRC-16/MODBUS", width: 2, littleEndian: true, compute: bytes => crc(bytes, 16, 0x8005, 0xffff, true, 0x0000) },
  "crc16-ccitt-false": { label: "CRC-16/CCITT-FALSE", width: 2, littleEndian: false, compute: bytes => crc(bytes, 16, 0x1021, 0xffff, false, 0x0000) },
  "crc16-xmodem": { label: "CRC-16/XMODEM", width: 2, littleEndian: false, compute: bytes => crc(bytes, 16, 0x1021, 0x0000, false, 0x0000) },
  "crc32": { label: "CRC-32", width: 4, littleEndian: false, compute: bytes => crc(bytes, 32, 0x04c11db7, 0xffffffff, true, 0xffffffff) },
};

export function isChecksumId(value: unknown): value is ChecksumId {
  return typeof value === "string" && (CHECKSUM_IDS as readonly string[]).includes(value);
}

/** Lê uma escolha salva (dado externo); `undefined` quando malformada. */
export function readChecksumChoice(value: unknown): ChecksumChoice | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return undefined;
  const choice = value as Partial<ChecksumChoice>;
  return isChecksumId(choice.algorithm) && typeof choice.swap === "boolean" ? { algorithm: choice.algorithm, swap: choice.swap } : undefined;
}

export function checksumValue(algorithm: ChecksumId, bytes: Uint8Array): number {
  return CHECKSUMS[algorithm].compute(bytes);
}

/** Bytes do checksum na ordem do quadro. */
export function checksumBytes(choice: ChecksumChoice, bytes: Uint8Array): Uint8Array {
  const { width, littleEndian } = CHECKSUMS[choice.algorithm];
  const value = checksumValue(choice.algorithm, bytes);
  const out = new Uint8Array(width);
  for (let index = 0; index < width; index++) out[index] = Math.floor(value / 256 ** (width - 1 - index)) & 0xff;
  return littleEndian !== choice.swap ? out.reverse() : out;
}

/** Dados seguidos do checksum (antes de qualquer fim de linha). */
export function withChecksum(bytes: Uint8Array, choice: ChecksumChoice | null): Uint8Array {
  return choice ? new Uint8Array([...bytes, ...checksumBytes(choice, bytes)]) : bytes;
}

export function formatHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).toUpperCase().padStart(2, "0")).join(" ");
}

export type FrameCheck =
  | { ok: true; expected: Uint8Array }
  | { ok: false; reason: "short"; expected?: undefined; received?: undefined }
  | { ok: false; reason: "mismatch"; expected: Uint8Array; received: Uint8Array };

/** Confere se o fim de um quadro completo é o checksum dos bytes anteriores. */
export function checkFrame(frame: Uint8Array, choice: ChecksumChoice): FrameCheck {
  const width = CHECKSUMS[choice.algorithm].width;
  if (frame.length <= width) return { ok: false, reason: "short" };
  const data = frame.subarray(0, frame.length - width);
  const received = frame.subarray(frame.length - width);
  const expected = checksumBytes(choice, data);
  return expected.every((byte, index) => byte === received[index])
    ? { ok: true, expected }
    : { ok: false, reason: "mismatch", expected, received: received.slice() };
}
