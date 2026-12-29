/**
 * Quadros binários configuráveis: delimitação incremental sobre o fluxo Serial
 * (uma leitura não é um quadro), conferência de checksum e decodificação de
 * campos. Os bytes originais continuam sendo a fonte; os campos são derivados.
 */
import { CHECKSUMS, type ChecksumChoice, checksumBytes, isChecksumId } from "./checksum";

export const FRAME_PROFILE_LIMIT = 10;
export const FRAME_FIELD_LIMIT = 32;
export const FRAME_MAX_LENGTH = 4096;
export const FRAME_PATTERN_MAX = 8;
export const FRAME_NAME_MAX = 40;

export type FrameMode = "delimiter" | "fixed" | "length";
export const FRAME_MODES: readonly FrameMode[] = ["delimiter", "fixed", "length"];
export type FieldType = "u8" | "i8" | "u16" | "i16" | "u32" | "i32" | "f32" | "hex" | "text";
export const FIELD_TYPES: readonly FieldType[] = ["u8", "i8", "u16", "i16", "u32", "i32", "f32", "hex", "text"];
const FIELD_SIZE: Partial<Record<FieldType, number>> = { u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4, f32: 4 };

export interface FrameField {
  name: string;
  /** Posição a partir do primeiro byte do quadro (inclui a sincronia). */
  offset: number;
  type: FieldType;
  /** Tamanho em bytes para `hex` e `text`; ignorado nos numéricos. */
  size: number;
  littleEndian: boolean;
  scale: number;
  add: number;
  unit: string;
}

export interface FrameProfile {
  id: string;
  name: string;
  mode: FrameMode;
  /** Sincronia/início em HEX ("AA 55"); obrigatória no modo `length`. */
  start: string;
  /** Fim em HEX; obrigatório no modo `delimiter`. */
  end: string;
  /** Tamanho total no modo `fixed`. */
  length: number;
  lengthOffset: number;
  lengthSize: 1 | 2;
  lengthLittleEndian: boolean;
  /** Tamanho total do quadro = valor do campo + ajuste. */
  lengthAdjust: number;
  maxLength: number;
  /** Checksum no fim do quadro (antes do delimitador final), cobrindo de `checksumFrom` até ele. */
  checksum: ChecksumChoice | null;
  checksumFrom: number;
  fields: FrameField[];
}

export type FrameProfileError =
  | "name" | "start" | "end" | "length" | "length_field" | "max_length" | "checksum" | "fields" | "field_name" | "field_range";

/** Bytes de um texto HEX ("AA 55", "aa55", "0xAA 0x55"); `null` se inválido. */
export function parseHexPattern(text: string): Uint8Array | null {
  const compact = text.replace(/0x/gi, "").replace(/[\s,]/g, "");
  if (compact.length % 2 || !/^[0-9a-f]*$/i.test(compact)) return null;
  const bytes = new Uint8Array(compact.length / 2);
  for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(compact.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

export function fieldSize(field: Pick<FrameField, "type" | "size">) {
  return FIELD_SIZE[field.type] ?? field.size;
}

function minimumLength(profile: FrameProfile, start: Uint8Array, end: Uint8Array) {
  const width = profile.checksum ? CHECKSUMS[profile.checksum.algorithm].width : 0;
  const header = profile.mode === "length" ? profile.lengthOffset + profile.lengthSize : start.length;
  return Math.max(header, profile.checksum ? profile.checksumFrom + width : 0, start.length) + (profile.mode === "delimiter" ? end.length : 0);
}

export function validateFrameProfile(profile: FrameProfile): FrameProfileError | null {
  if (!profile.name.trim() || profile.name.length > FRAME_NAME_MAX) return "name";
  const start = parseHexPattern(profile.start);
  const end = parseHexPattern(profile.end);
  if (!start || start.length > FRAME_PATTERN_MAX || (profile.mode === "length" && !start.length)) return "start";
  if (!end || end.length > FRAME_PATTERN_MAX || (profile.mode === "delimiter" && !end.length)) return "end";
  if (profile.maxLength < 1 || profile.maxLength > FRAME_MAX_LENGTH) return "max_length";
  if (profile.mode === "fixed" && (profile.length < Math.max(1, start.length) || profile.length > profile.maxLength)) return "length";
  if (profile.mode === "length" && (profile.lengthOffset < 0 || profile.lengthOffset + profile.lengthSize > profile.maxLength)) return "length_field";
  const limit = profile.mode === "fixed" ? profile.length : profile.maxLength;
  if (profile.checksum && (profile.checksumFrom < 0 || minimumLength(profile, start, end) > limit)) return "checksum";
  if (profile.fields.length > FRAME_FIELD_LIMIT) return "fields";
  for (const field of profile.fields) {
    if (!field.name.trim() || field.name.length > FRAME_NAME_MAX) return "field_name";
    const size = fieldSize(field);
    if (field.offset < 0 || size < 1 || field.offset + size > limit) return "field_range";
  }
  return null;
}

const integer = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
const finite = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) ? value : fallback;
const text = (value: unknown, max: number) => typeof value === "string" ? value.slice(0, max) : "";

function sanitizeField(value: unknown): FrameField | null {
  if (!value || typeof value !== "object") return null;
  const field = value as Record<string, unknown>;
  return {
    name: text(field.name, FRAME_NAME_MAX),
    offset: integer(field.offset, 0, 0, FRAME_MAX_LENGTH),
    type: FIELD_TYPES.includes(field.type as FieldType) ? field.type as FieldType : "u8",
    size: integer(field.size, 1, 1, FRAME_MAX_LENGTH),
    littleEndian: field.littleEndian === true,
    scale: finite(field.scale, 1),
    add: finite(field.add, 0),
    unit: text(field.unit, 12),
  };
}

/** Perfis salvos (ou importados) sem confiar no formato; perfis inválidos continuam editáveis. */
export function sanitizeFrameProfiles(value: unknown): FrameProfile[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const profiles: FrameProfile[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || profiles.length === FRAME_PROFILE_LIMIT) continue;
    const raw = item as Record<string, unknown>;
    const id = typeof raw.id === "string" && raw.id && !seen.has(raw.id) ? raw.id : newId();
    seen.add(id);
    const checksum = raw.checksum && typeof raw.checksum === "object" && isChecksumId((raw.checksum as ChecksumChoice).algorithm)
      ? { algorithm: (raw.checksum as ChecksumChoice).algorithm, swap: (raw.checksum as ChecksumChoice).swap === true }
      : null;
    profiles.push({
      id,
      name: text(raw.name, FRAME_NAME_MAX),
      mode: FRAME_MODES.includes(raw.mode as FrameMode) ? raw.mode as FrameMode : "delimiter",
      start: text(raw.start, 40),
      end: text(raw.end, 40),
      length: integer(raw.length, 8, 1, FRAME_MAX_LENGTH),
      lengthOffset: integer(raw.lengthOffset, 0, 0, FRAME_MAX_LENGTH),
      lengthSize: raw.lengthSize === 2 ? 2 : 1,
      lengthLittleEndian: raw.lengthLittleEndian === true,
      lengthAdjust: integer(raw.lengthAdjust, 0, -FRAME_MAX_LENGTH, FRAME_MAX_LENGTH),
      maxLength: integer(raw.maxLength, 256, 1, FRAME_MAX_LENGTH),
      checksum,
      checksumFrom: integer(raw.checksumFrom, 0, 0, FRAME_MAX_LENGTH),
      fields: Array.isArray(raw.fields)
        ? raw.fields.slice(0, FRAME_FIELD_LIMIT).map(sanitizeField).filter((field): field is FrameField => field !== null)
        : [],
    });
  }
  return profiles;
}

function newId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `frame-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function newFrameProfile(name = ""): FrameProfile {
  return {
    id: newId(), name, mode: "length", start: "AA 55", end: "", length: 8,
    lengthOffset: 2, lengthSize: 1, lengthLittleEndian: false, lengthAdjust: 0, maxLength: 256,
    checksum: null, checksumFrom: 0, fields: [],
  };
}

export function newFrameField(offset = 0): FrameField {
  return { name: "", offset, type: "u8", size: 1, littleEndian: false, scale: 1, add: 0, unit: "" };
}

export interface FieldValue {
  name: string;
  /** Número já escalado, texto/HEX, ou `undefined` quando o quadro não alcança o campo. */
  value: number | string | undefined;
  unit: string;
}

/** Valores dos campos de um quadro completo. */
export function decodeFields(fields: readonly FrameField[], frame: Uint8Array): FieldValue[] {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  return fields.map(field => {
    const size = fieldSize(field);
    if (field.offset + size > frame.length) return { name: field.name, value: undefined, unit: field.unit };
    const at = field.offset;
    let raw: number | string;
    switch (field.type) {
      case "u8": raw = view.getUint8(at); break;
      case "i8": raw = view.getInt8(at); break;
      case "u16": raw = view.getUint16(at, field.littleEndian); break;
      case "i16": raw = view.getInt16(at, field.littleEndian); break;
      case "u32": raw = view.getUint32(at, field.littleEndian); break;
      case "i32": raw = view.getInt32(at, field.littleEndian); break;
      case "f32": raw = view.getFloat32(at, field.littleEndian); break;
      case "hex": raw = Array.from(frame.subarray(at, at + size), byte => byte.toString(16).toUpperCase().padStart(2, "0")).join(" "); break;
      case "text": raw = new TextDecoder("utf-8", { fatal: false }).decode(frame.subarray(at, at + size)); break;
    }
    const value = typeof raw === "number" ? raw * field.scale + field.add : raw;
    return { name: field.name, value: typeof value === "number" && !Number.isFinite(value) ? undefined : value, unit: field.unit };
  });
}

export interface DecodedFrame {
  /** Número do quadro na sessão do decodificador, a partir de 1. */
  index: number;
  at: number;
  bytes: Uint8Array;
  /** Falso só no modo `delimiter`, que entrega o quadro delimitado com checksum errado. */
  ok: boolean;
  values: FieldValue[];
}

export interface FrameStats {
  frames: number;
  badChecksum: number;
  invalidLength: number;
  overlong: number;
  /** Bytes que não fizeram parte de nenhum quadro (lixo, ressincronia, excesso). */
  discarded: number;
}

function indexOf(buffer: Uint8Array, length: number, pattern: Uint8Array, from = 0) {
  outer: for (let index = from; index + pattern.length <= length; index++) {
    for (let offset = 0; offset < pattern.length; offset++) if (buffer[index + offset] !== pattern[offset]) continue outer;
    return index;
  }
  return -1;
}

/**
 * Delimitação incremental. Nos modos `fixed` e `length` um checksum errado
 * indica desalinhamento: o decodificador descarta 1 byte e procura de novo.
 * No modo `delimiter` o quadro já está delimitado e é entregue marcado.
 */
export class FrameDecoder {
  private buffer: Uint8Array;
  private length = 0;
  private readonly start: Uint8Array;
  private readonly end: Uint8Array;
  private readonly width: number;
  private next = 1;
  readonly stats: FrameStats = { frames: 0, badChecksum: 0, invalidLength: 0, overlong: 0, discarded: 0 };

  constructor(private readonly profile: FrameProfile, private readonly now: () => number = Date.now) {
    if (validateFrameProfile(profile)) throw new Error("invalid frame profile");
    this.start = parseHexPattern(profile.start)!;
    this.end = parseHexPattern(profile.end)!;
    this.width = profile.checksum ? CHECKSUMS[profile.checksum.algorithm].width : 0;
    this.buffer = new Uint8Array(profile.maxLength * 2 + 1024);
  }

  /** Bytes à espera de completar um quadro. */
  get pending() {
    return this.length;
  }

  push(bytes: Uint8Array): DecodedFrame[] {
    const frames: DecodedFrame[] = [];
    let offset = 0;
    while (offset < bytes.length) {
      const room = this.buffer.length - this.length;
      const take = Math.min(room, bytes.length - offset);
      this.buffer.set(bytes.subarray(offset, offset + take), this.length);
      this.length += take;
      offset += take;
      this.drain(frames);
    }
    return frames;
  }

  private consume(count: number) {
    this.buffer.copyWithin(0, count, this.length);
    this.length -= count;
  }

  private discard(count: number) {
    this.stats.discarded += count;
    this.consume(count);
  }

  private checksumOk(frame: Uint8Array) {
    if (!this.profile.checksum) return true;
    const dataEnd = frame.length - (this.profile.mode === "delimiter" ? this.end.length : 0);
    const position = dataEnd - this.width;
    if (position < this.profile.checksumFrom) return false;
    const expected = checksumBytes(this.profile.checksum, frame.subarray(this.profile.checksumFrom, position));
    return expected.every((byte, index) => byte === frame[position + index]);
  }

  private emit(frames: DecodedFrame[], size: number, ok: boolean) {
    const bytes = this.buffer.slice(0, size);
    this.consume(size);
    if (ok) this.stats.frames++;
    frames.push({ index: this.next++, at: this.now(), bytes, ok, values: decodeFields(this.profile.fields, bytes) });
  }

  private drain(frames: DecodedFrame[]) {
    const { profile, start, end } = this;
    for (;;) {
      if (start.length) {
        const found = indexOf(this.buffer, this.length, start);
        if (found < 0) {
          // Guarda o que pode ser o começo de uma sincronia partida entre leituras.
          const keep = Math.min(this.length, start.length - 1);
          if (this.length > keep) this.discard(this.length - keep);
          return;
        }
        if (found > 0) this.discard(found);
      }
      if (profile.mode === "fixed") {
        if (this.length < profile.length) return;
        if (this.checksumOk(this.buffer.subarray(0, profile.length))) this.emit(frames, profile.length, true);
        else { this.stats.badChecksum++; this.discard(1); }
        continue;
      }
      if (profile.mode === "length") {
        const header = profile.lengthOffset + profile.lengthSize;
        if (this.length < header) return;
        const value = profile.lengthSize === 1
          ? this.buffer[profile.lengthOffset]
          : profile.lengthLittleEndian
            ? this.buffer[profile.lengthOffset] | (this.buffer[profile.lengthOffset + 1] << 8)
            : (this.buffer[profile.lengthOffset] << 8) | this.buffer[profile.lengthOffset + 1];
        const total = value + profile.lengthAdjust;
        if (total < minimumLength(profile, start, end) || total > profile.maxLength) {
          this.stats.invalidLength++;
          this.discard(1);
          continue;
        }
        if (this.length < total) return;
        if (this.checksumOk(this.buffer.subarray(0, total))) this.emit(frames, total, true);
        else { this.stats.badChecksum++; this.discard(1); }
        continue;
      }
      // delimiter
      const found = indexOf(this.buffer, this.length, end, start.length);
      if (found < 0) {
        if (this.length > profile.maxLength) {
          // Sem fim dentro do máximo: descarta, guardando um possível fim partido.
          this.stats.overlong++;
          this.discard(this.length - Math.min(this.length, end.length - 1));
        }
        return;
      }
      const total = found + end.length;
      if (total > profile.maxLength) {
        this.stats.overlong++;
        this.discard(total);
        continue;
      }
      const ok = this.checksumOk(this.buffer.subarray(0, total));
      if (!ok) this.stats.badChecksum++;
      this.emit(frames, total, ok);
    }
  }
}

/** Nome de série no plotter: prefixo do perfil, sem confundir com campos de texto. */
export function frameSeriesName(profile: Pick<FrameProfile, "name">, field: Pick<FieldValue, "name">) {
  return `${profile.name.trim()}.${field.name}`;
}
