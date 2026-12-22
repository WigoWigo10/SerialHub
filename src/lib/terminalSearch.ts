// Busca e filtro do terminal, independentes de React e do xterm.
// Agem só sobre o texto apresentado; bytes, gravação e analisador não mudam.

export interface SearchQuery {
  text: string;
  regex: boolean;
  caseSensitive: boolean;
  /** Modo HEX do monitor: "0d0a" ou "0D 0A" casam com a apresentação "0D 0A". */
  hex: boolean;
}

export type CompiledSearch =
  | { ok: true; source: string; caseSensitive: boolean; pattern: RegExp }
  | { ok: false; error: "invalid_regex" | "empty_match" | "invalid_hex" };

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Converte a consulta em uma expressão única, usada tanto pelo addon de busca
 * (regex: true) quanto pelo filtro. Consulta vazia retorna null.
 */
export function compileSearch(query: SearchQuery): CompiledSearch | null {
  if (query.text.trim() === "") return null;
  let source: string;
  let caseSensitive = query.caseSensitive;
  if (query.regex) {
    source = query.text;
  } else if (query.hex) {
    const digits = query.text.replace(/\s+/g, "");
    if (!/^[0-9a-f]+$/i.test(digits) || digits.length % 2 !== 0) return { ok: false, error: "invalid_hex" };
    // Bytes separados por espaços (inclusive na quebra de linha visual).
    source = digits.match(/../g)!.map(pair => pair.toUpperCase()).join("\\s+");
    caseSensitive = false;
  } else {
    source = escape(query.text);
  }
  let pattern: RegExp;
  try {
    pattern = new RegExp(source, caseSensitive ? "" : "i");
  } catch {
    return { ok: false, error: "invalid_regex" };
  }
  // Um padrão que casa com vazio marcaria todas as posições e todas as linhas.
  if (pattern.test("")) return { ok: false, error: "empty_match" };
  return { ok: true, source, caseSensitive, pattern };
}

export interface BufferRow {
  text: string;
  /** Continuação visual da linha anterior (quebra automática do xterm). */
  wrapped: boolean;
}

export interface LogicalLine {
  text: string;
  /** Índice da primeira linha do buffer que compõe esta linha. */
  row: number;
}

/** Junta as quebras visuais em linhas lógicas, na ordem do buffer. */
export function logicalLines(rows: readonly BufferRow[]): LogicalLine[] {
  const lines: LogicalLine[] = [];
  rows.forEach((row, index) => {
    const last = lines[lines.length - 1];
    if (row.wrapped && last) last.text += row.text;
    else lines.push({ text: row.text, row: index });
  });
  return lines;
}

export type FilterMode = "include" | "exclude";

export interface FilterResult {
  lines: LogicalLine[];
  /** Linhas com conteúdo avaliadas; linhas em branco não entram no filtro. */
  total: number;
}

/**
 * Filtra as linhas lógicas. A última linha pode estar incompleta (leitura
 * Serial sem fim de linha): ela é avaliada como está e reavaliada na próxima
 * chamada, quando o restante tiver chegado.
 */
export function filterLines(lines: readonly LogicalLine[], search: CompiledSearch & { ok: true }, mode: FilterMode): FilterResult {
  const evaluated = lines.filter(line => line.text.trim() !== "");
  const keep = evaluated.filter(line => search.pattern.test(line.text) === (mode === "include"));
  return { lines: keep, total: evaluated.length };
}
