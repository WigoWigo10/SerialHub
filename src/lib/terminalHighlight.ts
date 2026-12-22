// Regras de destaque de linhas do terminal, independentes de React e do xterm.
// O destaque é só apresentação: o texto, os bytes e a gravação não mudam.

import { compileSearch, type LogicalLine } from "./terminalSearch";

export const HIGHLIGHT_RULE_LIMIT = 20;
export const HIGHLIGHT_PATTERN_MAX = 200;
export const HIGHLIGHT_COLORS = ["red", "yellow", "green", "blue", "purple", "gray"] as const;
export type HighlightColor = typeof HIGHLIGHT_COLORS[number];

export interface HighlightRule {
  id: string;
  pattern: string;
  regex: boolean;
  caseSensitive: boolean;
  color: HighlightColor;
  enabled: boolean;
}

export type HighlightRuleError = "empty" | "too_long" | "invalid_regex" | "empty_match";

export function validateHighlightRule(rule: Pick<HighlightRule, "pattern" | "regex" | "caseSensitive">): HighlightRuleError | null {
  if (rule.pattern.trim() === "") return "empty";
  if (rule.pattern.length > HIGHLIGHT_PATTERN_MAX) return "too_long";
  const compiled = compileSearch({ text: rule.pattern, regex: rule.regex, caseSensitive: rule.caseSensitive, hex: false });
  return compiled && !compiled.ok && compiled.error !== "invalid_hex" ? compiled.error : null;
}

/**
 * Regras salvas são dado externo: entradas malformadas, repetidas ou além do
 * limite são descartadas; as válidas mantêm ordem e campos.
 */
export function sanitizeHighlightRules(value: unknown): HighlightRule[] {
  if (!Array.isArray(value)) return [];
  const rules: HighlightRule[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (rules.length === HIGHLIGHT_RULE_LIMIT) break;
    if (!item || typeof item !== "object") continue;
    const rule = item as Partial<HighlightRule>;
    if (typeof rule.id !== "string" || !rule.id || ids.has(rule.id)) continue;
    if (typeof rule.pattern !== "string" || typeof rule.regex !== "boolean" || typeof rule.caseSensitive !== "boolean"
      || typeof rule.enabled !== "boolean" || !HIGHLIGHT_COLORS.includes(rule.color as HighlightColor)) continue;
    // Padrões inválidos ficam salvos para o usuário corrigir; eles só não pintam.
    if (rule.pattern.length > HIGHLIGHT_PATTERN_MAX) continue;
    ids.add(rule.id);
    rules.push({ id: rule.id, pattern: rule.pattern, regex: rule.regex, caseSensitive: rule.caseSensitive, color: rule.color as HighlightColor, enabled: rule.enabled });
  }
  return rules;
}

export interface CompiledHighlight { id: string; color: HighlightColor; pattern: RegExp }

/** Regras ativas e válidas, na ordem de prioridade (a primeira que casa vence). */
export function compileHighlightRules(rules: readonly HighlightRule[]): CompiledHighlight[] {
  const compiled: CompiledHighlight[] = [];
  for (const rule of rules) {
    if (!rule.enabled || validateHighlightRule(rule)) continue;
    const search = compileSearch({ text: rule.pattern, regex: rule.regex, caseSensitive: rule.caseSensitive, hex: false });
    if (search?.ok) compiled.push({ id: rule.id, color: rule.color, pattern: search.pattern });
  }
  return compiled;
}

export function highlightFor(text: string, rules: readonly CompiledHighlight[]): CompiledHighlight | undefined {
  if (text.trim() === "") return undefined;
  return rules.find(rule => rule.pattern.test(text));
}

export interface HighlightRange { row: number; rows: number; color: HighlightColor }

/**
 * Linhas a pintar. `rowCount` dá quantas linhas do buffer cada linha lógica
 * ocupa (quebras visuais). A última linha só é pintada quando `lastComplete`,
 * porque uma leitura Serial pode terminar no meio dela.
 */
export function highlightRanges(lines: readonly LogicalLine[], rowCount: (index: number) => number,
  rules: readonly CompiledHighlight[], lastComplete: boolean): HighlightRange[] {
  if (rules.length === 0) return [];
  const ranges: HighlightRange[] = [];
  const end = lastComplete ? lines.length : lines.length - 1;
  for (let index = 0; index < end; index++) {
    const match = highlightFor(lines[index].text, rules);
    if (match) ranges.push({ row: lines[index].row, rows: rowCount(index), color: match.color });
  }
  return ranges;
}

let sequence = 0;
const newId = () => `hl-${Date.now().toString(36)}-${(sequence++).toString(36)}`;

export function newHighlightRule(partial: Partial<Omit<HighlightRule, "id">> = {}): HighlightRule {
  return { id: newId(), pattern: "", regex: false, caseSensitive: false, color: "red", enabled: true, ...partial };
}

/** Níveis de log do ESP-IDF ("E (123) tag: ..."). */
export function espIdfPreset(): HighlightRule[] {
  return [
    newHighlightRule({ pattern: "^E \\(\\d+\\)", regex: true, caseSensitive: true, color: "red" }),
    newHighlightRule({ pattern: "^W \\(\\d+\\)", regex: true, caseSensitive: true, color: "yellow" }),
  ];
}

export function genericPreset(): HighlightRule[] {
  return [
    newHighlightRule({ pattern: "\\b(error|fail(ed|ure)?|fatal)\\b", regex: true, color: "red" }),
    newHighlightRule({ pattern: "\\b(warn(ing)?)\\b", regex: true, color: "yellow" }),
  ];
}

type Palette = Record<HighlightColor, { background: string; foreground: string }>;

/** Fundo da linha e texto com contraste ≥ 4,5:1 (≥ 7:1 em alto contraste). */
export const HIGHLIGHT_PALETTES: Record<"dark" | "light" | "dark-contrast" | "light-contrast", Palette> = {
  dark: {
    red: { background: "#4c1d1d", foreground: "#fecaca" }, yellow: { background: "#422f06", foreground: "#fef08a" },
    green: { background: "#14361f", foreground: "#bbf7d0" }, blue: { background: "#172a4f", foreground: "#bfdbfe" },
    purple: { background: "#33204f", foreground: "#e9d5ff" }, gray: { background: "#262b33", foreground: "#e2e8f0" },
  },
  light: {
    red: { background: "#fee2e2", foreground: "#7f1d1d" }, yellow: { background: "#fef3c7", foreground: "#713f12" },
    green: { background: "#dcfce7", foreground: "#14532d" }, blue: { background: "#dbeafe", foreground: "#1e3a8a" },
    purple: { background: "#f3e8ff", foreground: "#581c87" }, gray: { background: "#e2e8f0", foreground: "#0f172a" },
  },
  "dark-contrast": {
    red: { background: "#5c0000", foreground: "#ffffff" }, yellow: { background: "#4d3d00", foreground: "#ffffff" },
    green: { background: "#003d14", foreground: "#ffffff" }, blue: { background: "#00265c", foreground: "#ffffff" },
    purple: { background: "#3d004d", foreground: "#ffffff" }, gray: { background: "#333333", foreground: "#ffffff" },
  },
  "light-contrast": {
    red: { background: "#ffd6d6", foreground: "#000000" }, yellow: { background: "#fff0a8", foreground: "#000000" },
    green: { background: "#ccf5d6", foreground: "#000000" }, blue: { background: "#d6e4ff", foreground: "#000000" },
    purple: { background: "#f0d6ff", foreground: "#000000" }, gray: { background: "#e0e0e0", foreground: "#000000" },
  },
};
