const MAX_LINE_BYTES = 8192;
const MAX_FIELDS = 32;
const DEFAULT_SAMPLES = 300;
/** Window sizes the plotter offers; the largest bounds the retained history. */
export const ANALYZER_WINDOWS = [300, 1000, 3000] as const;
export type AnalyzerWindow = (typeof ANALYZER_WINDOWS)[number];
const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?`;
const NUMBER_RE = new RegExp(`^${NUMBER}$`, "i");
const PAIR_RE = new RegExp(String.raw`(?:^|[\s,;])([A-Za-z_][\w.\-]*)\s*[:=]\s*(${NUMBER})(?=[\s,;]|$)`, "gi");

export function isAnalyzerWindow(value: unknown): value is AnalyzerWindow {
  return ANALYZER_WINDOWS.includes(value as AnalyzerWindow);
}

export interface NumericSample {
  line: number;
  /** Arrival time (ms since epoch) of the line terminator. */
  at: number;
  fields: ReadonlyMap<string, number>;
}

function delimitedFields(line: string): string[] {
  let inQuotes = false;
  const separators = new Set<string>();
  for (const char of line) {
    if (char === '"') inQuotes = !inQuotes;
    if (!inQuotes && (char === "\t" || char === ";" || char === ",")) separators.add(char);
  }
  if (inQuotes) return [];
  const delimiter = separators.has("\t") ? "\t" : separators.has(";") ? ";" : ",";
  const fields: string[] = [];
  let field = "";
  for (let i = 0; i < line.length && fields.length < MAX_FIELDS; i++) {
    const char = line[i];
    if (char === '"' && inQuotes && line[i + 1] === '"') {
      field += '"';
      i++;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes && char === delimiter) {
      fields.push(field.trim());
      field = "";
    } else {
      field += char;
    }
  }
  if (fields.length < MAX_FIELDS) fields.push(field.trim());
  return fields;
}

export function numericFields(line: string): ReadonlyMap<string, number> {
  const fields = new Map<string, number>();
  const text = line.trim();
  if (text.startsWith("{")) {
    try {
      const object: Record<string, unknown> = JSON.parse(text);
      for (const [key, value] of Object.entries(object)) {
        if (fields.size === MAX_FIELDS) break;
        if (key && typeof value === "number" && Number.isFinite(value)) fields.set(key, value);
      }
    } catch { /* Skip malformed structured lines. */ }
    return fields;
  }
  // name:value / name=value pairs, separated by spaces, commas or semicolons.
  for (const match of text.matchAll(PAIR_RE)) {
    if (fields.size === MAX_FIELDS) break;
    const number = Number(match[2]);
    if (Number.isFinite(number)) fields.set(match[1], number);
  }
  if (fields.size) return fields;
  // Without a , ; or tab separator, whitespace separates the columns.
  const columns = /[,;\t"]/.test(text) ? delimitedFields(line) : text.split(/\s+/).slice(0, MAX_FIELDS);
  for (const [index, field] of columns.entries()) {
    if (NUMBER_RE.test(field)) {
      const number = Number(field);
      if (Number.isFinite(number)) fields.set(`#${index + 1}`, number);
    }
  }
  return fields;
}

export class SerialAnalyzerBuffer {
  private readonly decoder = new TextDecoder();
  private readonly buffer = new Uint8Array(MAX_LINE_BYTES);
  private length = 0;
  private skipLine = false;
  private afterCr = false;
  private readonly history: NumericSample[] = [];
  private line = 0;
  private overlong = 0;
  private dropped = 0;
  private capacity: number;

  constructor(capacity: number = DEFAULT_SAMPLES, private readonly now: () => number = Date.now) {
    this.capacity = isAnalyzerWindow(capacity) ? capacity : DEFAULT_SAMPLES;
  }

  /** Changes the window; shrinking discards (and counts) the oldest samples. */
  setCapacity(capacity: number) {
    if (!isAnalyzerWindow(capacity)) return;
    this.capacity = capacity;
    this.trim();
  }

  private trim() {
    const excess = this.history.length - this.capacity;
    if (excess > 0) {
      this.history.splice(0, excess);
      this.dropped += excess;
    }
  }

  receive(bytes: Uint8Array) {
    for (const byte of bytes) {
      if (byte === 10 || byte === 13) {
        if (byte === 10 && this.afterCr) {
          this.afterCr = false;
          continue;
        }
        this.afterCr = byte === 13;
        this.line++;
        if (!this.skipLine) {
          const fields = numericFields(this.decoder.decode(this.buffer.subarray(0, this.length)));
          if (fields.size) {
            this.history.push({ line: this.line, at: this.now(), fields });
            this.trim();
          }
        }
        this.length = 0;
        this.skipLine = false;
      } else {
        this.afterCr = false;
        if (this.skipLine) continue;
        if (this.length >= this.buffer.length) {
          this.skipLine = true;
          this.overlong++;
        } else {
          this.buffer[this.length++] = byte;
        }
      }
    }
  }

  /**
   * Amostra que não vem de uma linha de texto (um quadro decodificado, por
   * exemplo): `line` passa a numerar as amostras recebidas assim.
   */
  addSample(fields: ReadonlyMap<string, number>) {
    this.line++;
    if (!fields.size) return;
    this.history.push({ line: this.line, at: this.now(), fields });
    this.trim();
  }

  snapshot() {
    return {
      samples: this.history.slice(),
      lines: this.line,
      overlong: this.overlong,
      dropped: this.dropped,
      capacity: this.capacity,
    };
  }
}

function csvCell(text: string) {
  // Names come from the device: separators, quotes and control characters
  // become "_" (so no locale splits the header), then a leading formula
  // character is neutralised.
  const clean = text.replace(/[\u0000-\u001f\u007f",;]/g, "_");
  return /^\s*[=+\-@]/.test(clean) ? `'${clean}` : clean;
}

/** CSV of the given series (empty cell when a line lacks a field). */
export function samplesToCsv(samples: readonly NumericSample[], fields: readonly string[]) {
  const rows = [["line", "time", ...fields].map(csvCell).join(",")];
  for (const sample of samples) {
    const values = fields.map(field => {
      const value = sample.fields.get(field);
      return value === undefined ? "" : String(value);
    });
    rows.push([String(sample.line), new Date(sample.at).toISOString(), ...values].join(","));
  }
  return rows.join("\r\n") + "\r\n";
}
