// Representações e retenção da tela Bluetooth LE, independentes de React.
// Os bytes recebidos continuam sendo a fonte; HEX e TXT são derivados.

export interface Retained<T> { values: T[]; dropped: number }

/** Acrescenta eventos mantendo os `limit` mais recentes e conta os retirados. */
export function appendRetained<T>(previous: Retained<T>, incoming: T[], limit: number): Retained<T> {
  const all = [...previous.values, ...incoming];
  const excess = Math.max(0, all.length - Math.max(0, limit));
  return { values: excess ? all.slice(excess) : all, dropped: previous.dropped + excess };
}

/** Decodifica UTF-8 sem esconder bytes inválidos (marcados com U+FFFD e `invalid`). */
export function bytesToText(bytes: ArrayLike<number>): { text: string; invalid: boolean } {
  const buffer = Uint8Array.from(bytes);
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(buffer), invalid: false };
  } catch {
    return { text: new TextDecoder("utf-8").decode(buffer), invalid: true };
  }
}

const SIG_BASE = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/i;

// Subconjunto dos nomes atribuídos pelo Bluetooth SIG (Assigned Numbers).
const SIG_NAMES = new Map<string, string>([
  ["1800", "Generic Access"],
  ["1801", "Generic Attribute"],
  ["180a", "Device Information"],
  ["180d", "Heart Rate"],
  ["180f", "Battery"],
  ["1809", "Health Thermometer"],
  ["1812", "Human Interface Device"],
  ["1816", "Cycling Speed and Cadence"],
  ["1818", "Cycling Power"],
  ["181a", "Environmental Sensing"],
  ["181c", "User Data"],
  ["2a00", "Device Name"],
  ["2a01", "Appearance"],
  ["2a04", "Peripheral Preferred Connection Parameters"],
  ["2a05", "Service Changed"],
  ["2a19", "Battery Level"],
  ["2a1c", "Temperature Measurement"],
  ["2a23", "System ID"],
  ["2a24", "Model Number String"],
  ["2a25", "Serial Number String"],
  ["2a26", "Firmware Revision String"],
  ["2a27", "Hardware Revision String"],
  ["2a28", "Software Revision String"],
  ["2a29", "Manufacturer Name String"],
  ["2a37", "Heart Rate Measurement"],
  ["2a38", "Body Sensor Location"],
  ["2a6d", "Pressure"],
  ["2a6e", "Temperature"],
  ["2a6f", "Humidity"],
  ["2aa6", "Central Address Resolution"],
]);

/** Nome padrão do SIG para UUIDs na base Bluetooth; `undefined` quando desconhecido. */
export function gattName(uuid: string): string | undefined {
  const match = SIG_BASE.exec(uuid.trim());
  return match ? SIG_NAMES.get(match[1].toLowerCase()) : undefined;
}

/**
 * Conta falhas consecutivas da verificação periódica da conexão. Só sinaliza
 * `report` quando a sequência atinge `threshold`, evitando alertas repetidos.
 */
export function nextFailureStreak(streak: number, failed: boolean, threshold: number): { streak: number; report: boolean } {
  if (!failed) return { streak: 0, report: false };
  const next = streak + 1;
  return { streak: next, report: next === threshold };
}

/** Detalhe legível de um erro sem formato conhecido. */
export function errorDetail(error: unknown): string | undefined {
  if (typeof error === "string") return error.trim() || undefined;
  if (error instanceof Error) return error.message.trim() || undefined;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message.trim() || undefined;
  }
  return undefined;
}
