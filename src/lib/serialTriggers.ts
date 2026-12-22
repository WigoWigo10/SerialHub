import { compileSearch } from "./terminalSearch";

export const TRIGGER_LIMIT = 10;
export const TRIGGER_PATTERN_MAX = 200;
export const TRIGGER_COOLDOWN_MIN_MS = 1000;
export const TRIGGER_COOLDOWN_MAX_MS = 3_600_000;
export const TRIGGER_COOLDOWN_DEFAULT_MS = 5000;
export const TRIGGER_FIRES_MAX = 1000;
export const TRIGGER_FIRES_DEFAULT = 20;
/** Texto da linha guardado no histórico e na notificação. */
export const TRIGGER_LINE_MAX = 200;
export const TRIGGER_LOG_LIMIT = 20;

export interface TriggerRule {
  id: string;
  pattern: string;
  regex: boolean;
  caseSensitive: boolean;
  enabled: boolean;
  notify: boolean;
  sound: boolean;
  pauseScroll: boolean;
  /** Macro enviada uma vez por disparo (sem a repetição da macro). */
  macroId: string | null;
  cooldownMs: number;
  /** Disparos permitidos por sessão Serial. */
  maxPerSession: number;
}

export type TriggerError = "empty" | "too_long" | "invalid_regex" | "empty_match" | "no_action" | "cooldown" | "max";

export function hasAction(rule: Pick<TriggerRule, "notify" | "sound" | "pauseScroll" | "macroId">): boolean {
  return rule.notify || rule.sound || rule.pauseScroll || rule.macroId !== null;
}

export function validateTriggerRule(rule: TriggerRule): TriggerError | null {
  if (rule.pattern.trim() === "") return "empty";
  if (rule.pattern.length > TRIGGER_PATTERN_MAX) return "too_long";
  const compiled = compileSearch({ text: rule.pattern, regex: rule.regex, caseSensitive: rule.caseSensitive, hex: false });
  if (compiled && !compiled.ok && compiled.error !== "invalid_hex") return compiled.error;
  if (!hasAction(rule)) return "no_action";
  if (!Number.isInteger(rule.cooldownMs) || rule.cooldownMs < TRIGGER_COOLDOWN_MIN_MS || rule.cooldownMs > TRIGGER_COOLDOWN_MAX_MS) return "cooldown";
  if (!Number.isInteger(rule.maxPerSession) || rule.maxPerSession < 1 || rule.maxPerSession > TRIGGER_FIRES_MAX) return "max";
  return null;
}

/**
 * Regras salvas são dado externo: entradas malformadas, repetidas ou além do
 * limite são descartadas. Regras inválidas mas bem formadas ficam para correção.
 */
export function sanitizeTriggerRules(value: unknown): TriggerRule[] {
  if (!Array.isArray(value)) return [];
  const rules: TriggerRule[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (rules.length === TRIGGER_LIMIT) break;
    if (!item || typeof item !== "object") continue;
    const rule = item as Partial<TriggerRule>;
    if (typeof rule.id !== "string" || !rule.id || ids.has(rule.id)) continue;
    if (typeof rule.pattern !== "string" || rule.pattern.length > TRIGGER_PATTERN_MAX) continue;
    if (![rule.regex, rule.caseSensitive, rule.enabled, rule.notify, rule.sound, rule.pauseScroll].every(flag => typeof flag === "boolean")) continue;
    if (rule.macroId !== null && typeof rule.macroId !== "string") continue;
    if (typeof rule.cooldownMs !== "number" || typeof rule.maxPerSession !== "number") continue;
    ids.add(rule.id);
    rules.push({
      id: rule.id, pattern: rule.pattern, regex: rule.regex!, caseSensitive: rule.caseSensitive!, enabled: rule.enabled!,
      notify: rule.notify!, sound: rule.sound!, pauseScroll: rule.pauseScroll!, macroId: rule.macroId ?? null,
      cooldownMs: rule.cooldownMs, maxPerSession: rule.maxPerSession,
    });
  }
  return rules;
}

let sequence = 0;
export function newTriggerRule(partial: Partial<Omit<TriggerRule, "id">> = {}): TriggerRule {
  return {
    id: `tg-${Date.now().toString(36)}-${(sequence++).toString(36)}`,
    pattern: "", regex: false, caseSensitive: false, enabled: true,
    notify: true, sound: false, pauseScroll: false, macroId: null,
    cooldownMs: TRIGGER_COOLDOWN_DEFAULT_MS, maxPerSession: TRIGGER_FIRES_DEFAULT,
    ...partial,
  };
}

export interface TriggerFire {
  ruleId: string;
  pattern: string;
  /** Linha que disparou, cortada em TRIGGER_LINE_MAX caracteres. */
  line: string;
  at: number;
}

interface Armed { rule: TriggerRule; pattern: RegExp }

/**
 * Avalia linhas completas recebidas. Cada regra ativa e válida dispara de
 * forma independente, respeitando o intervalo mínimo e o limite por sessão.
 */
export class TriggerEngine {
  private armed: Armed[] = [];
  private lastFire = new Map<string, number>();
  private fires = new Map<string, number>();

  setRules(rules: readonly TriggerRule[]) {
    this.armed = rules.flatMap(rule => {
      if (!rule.enabled || validateTriggerRule(rule)) return [];
      const compiled = compileSearch({ text: rule.pattern, regex: rule.regex, caseSensitive: rule.caseSensitive, hex: false });
      return compiled?.ok ? [{ rule, pattern: compiled.pattern }] : [];
    });
  }

  /** Nova sessão: contadores e intervalos recomeçam. */
  reset() {
    this.lastFire.clear();
    this.fires.clear();
  }

  firesFor(ruleId: string) { return this.fires.get(ruleId) ?? 0; }

  evaluate(line: string, now: number): { rule: TriggerRule; fire: TriggerFire }[] {
    if (line.trim() === "") return [];
    const result: { rule: TriggerRule; fire: TriggerFire }[] = [];
    for (const { rule, pattern } of this.armed) {
      pattern.lastIndex = 0;
      if (!pattern.test(line)) continue;
      const count = this.fires.get(rule.id) ?? 0;
      if (count >= rule.maxPerSession) continue;
      const last = this.lastFire.get(rule.id);
      if (last !== undefined && now - last < rule.cooldownMs) continue;
      this.fires.set(rule.id, count + 1);
      this.lastFire.set(rule.id, now);
      result.push({ rule, fire: { ruleId: rule.id, pattern: rule.pattern, line: line.slice(0, TRIGGER_LINE_MAX), at: now } });
    }
    return result;
  }
}
