import { ArrowDown, ArrowUp, Highlighter, Plus, Trash2 } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useSettingsStore } from "../../stores/settingsStore";
import { useLanguage } from "../../hooks/useLanguage";
import type { LanguageKey } from "../../i18n/translations";
import {
  HIGHLIGHT_COLORS, HIGHLIGHT_PALETTES, HIGHLIGHT_PATTERN_MAX, HIGHLIGHT_RULE_LIMIT, espIdfPreset, genericPreset,
  newHighlightRule, sanitizeHighlightRules, validateHighlightRule, type HighlightRule,
} from "../../lib/terminalHighlight";

const sectionTitle = "flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200";
const card = "rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900";
const button = "inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800";
const iconButton = "rounded p-1.5 text-slate-600 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800";
const toggleOn = "border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-950/40 dark:text-blue-200";
const toggleOff = "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300";

/** Regras de destaque do terminal. Cada alteração repinta todo o histórico retido. */
export function HighlightRulesSection() {
  const { rawRules, setRules, theme, highContrast } = useSettingsStore(useShallow(state => ({
    rawRules: state.highlightRules,
    setRules: state.setHighlightRules,
    theme: state.theme,
    highContrast: state.highContrast ?? state.systemPrefersContrast,
  })));
  const { t } = useLanguage();
  const rules = sanitizeHighlightRules(rawRules);
  const palette = HIGHLIGHT_PALETTES[`${theme}${highContrast ? "-contrast" : ""}` as keyof typeof HIGHLIGHT_PALETTES];
  const full = rules.length >= HIGHLIGHT_RULE_LIMIT;

  const update = (id: string, patch: Partial<HighlightRule>) => setRules(rules.map(rule => rule.id === id ? { ...rule, ...patch } : rule));
  const move = (index: number, delta: number) => {
    const next = [...rules];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    setRules(next);
  };
  const addPreset = (preset: HighlightRule[]) => {
    const known = new Set(rules.map(rule => `${rule.regex}:${rule.caseSensitive}:${rule.pattern}`));
    const fresh = preset.filter(rule => !known.has(`${rule.regex}:${rule.caseSensitive}:${rule.pattern}`));
    setRules([...rules, ...fresh].slice(0, HIGHLIGHT_RULE_LIMIT));
  };

  return (
    <section aria-labelledby="settings-highlights" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="settings-highlights" className={sectionTitle}><Highlighter size={16} aria-hidden="true" />{t("settings_highlights")}</h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={full} onClick={() => addPreset(espIdfPreset())}>{t("highlight_preset_esp")}</button>
          <button type="button" className={button} disabled={full} onClick={() => addPreset(genericPreset())}>{t("highlight_preset_generic")}</button>
          <button type="button" className={button} disabled={full} onClick={() => setRules([...rules, newHighlightRule()])}>
            <Plus size={14} aria-hidden="true" />{t("highlight_add")}
          </button>
        </div>
      </div>
      <div className={`${card} space-y-3`}>
        <p className="text-xs text-slate-600 dark:text-slate-400">{t("settings_highlights_hint")}</p>
        {rules.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">{t("highlight_empty")}</p>}
        <ol className="space-y-2">
          {rules.map((rule, index) => {
            const error = validateHighlightRule(rule);
            const errorId = `highlight-error-${rule.id}`;
            const colors = palette[rule.color];
            return (
              <li key={rule.id} className="flex flex-wrap items-center gap-2 rounded-md border border-slate-200 p-2 dark:border-slate-800">
                <input type="checkbox" checked={rule.enabled} onChange={event => update(rule.id, { enabled: event.target.checked })}
                  aria-label={t("highlight_enabled")} className="accent-blue-600" />
                <input type="text" value={rule.pattern} maxLength={HIGHLIGHT_PATTERN_MAX} spellCheck={false}
                  onChange={event => update(rule.id, { pattern: event.target.value })}
                  aria-label={t("highlight_pattern")} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
                  placeholder={t("highlight_pattern")}
                  style={{ backgroundColor: colors.background, color: colors.foreground }}
                  className={`min-w-0 flex-1 basis-48 rounded border px-2 py-1 font-mono text-xs ${error ? "border-red-500" : "border-transparent"}`} />
                <button type="button" aria-pressed={rule.caseSensitive} title={t("highlight_case")} aria-label={t("highlight_case")}
                  onClick={() => update(rule.id, { caseSensitive: !rule.caseSensitive })}
                  className={`rounded border px-1.5 py-0.5 font-mono text-xs ${rule.caseSensitive ? toggleOn : toggleOff}`}>Aa</button>
                <button type="button" aria-pressed={rule.regex} title={t("highlight_regex")} aria-label={t("highlight_regex")}
                  onClick={() => update(rule.id, { regex: !rule.regex })}
                  className={`rounded border px-1.5 py-0.5 font-mono text-xs ${rule.regex ? toggleOn : toggleOff}`}>.*</button>
                <select value={rule.color} aria-label={t("highlight_color")} onChange={event => update(rule.id, { color: event.target.value as HighlightRule["color"] })}
                  className="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-900">
                  {HIGHLIGHT_COLORS.map(color => <option key={color} value={color}>{t(`highlight_color_${color}` as LanguageKey)}</option>)}
                </select>
                <button type="button" className={iconButton} disabled={index === 0} onClick={() => move(index, -1)} aria-label={t("highlight_up")} title={t("highlight_up")}><ArrowUp size={14} aria-hidden="true" /></button>
                <button type="button" className={iconButton} disabled={index === rules.length - 1} onClick={() => move(index, 1)} aria-label={t("highlight_down")} title={t("highlight_down")}><ArrowDown size={14} aria-hidden="true" /></button>
                <button type="button" className={iconButton} onClick={() => setRules(rules.filter(item => item.id !== rule.id))} aria-label={t("highlight_remove")} title={t("highlight_remove")}><Trash2 size={14} aria-hidden="true" /></button>
                {error && <p id={errorId} role="alert" className="basis-full text-xs text-red-600 dark:text-red-400">{t(`highlight_error_${error}` as LanguageKey)}</p>}
              </li>
            );
          })}
        </ol>
        {full && <p className="text-xs text-slate-600 dark:text-slate-400">{t("highlight_limit")}</p>}
      </div>
    </section>
  );
}
