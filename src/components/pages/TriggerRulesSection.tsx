import { Plus, Trash2, Zap } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useSettingsStore } from "../../stores/settingsStore";
import { useLanguage } from "../../hooks/useLanguage";
import type { LanguageKey } from "../../i18n/translations";
import { sanitizeMacros } from "../../lib/serialMacros";
import {
  TRIGGER_COOLDOWN_MAX_MS, TRIGGER_COOLDOWN_MIN_MS, TRIGGER_FIRES_MAX, TRIGGER_LIMIT, TRIGGER_PATTERN_MAX,
  newTriggerRule, sanitizeTriggerRules, validateTriggerRule, type TriggerRule,
} from "../../lib/serialTriggers";

const sectionTitle = "flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200";
const card = "rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900";
const button = "inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800";
const toggleOn = "border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-950/40 dark:text-blue-200";
const toggleOff = "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300";
const field = "rounded border border-slate-300 bg-white px-1.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-900";

/** Gatilhos: ações disparadas por linhas recebidas. Avaliados em qualquer tela. */
export function TriggerRulesSection() {
  const { rawRules, setRules, enabled, setEnabled, rawMacros, log } = useSettingsStore(useShallow(state => ({
    rawRules: state.triggers,
    setRules: state.setTriggers,
    enabled: state.triggersEnabled,
    setEnabled: state.setTriggersEnabled,
    rawMacros: state.macros,
    log: state.triggerLog,
  })));
  const { t } = useLanguage();
  const rules = sanitizeTriggerRules(rawRules);
  const macros = sanitizeMacros(rawMacros);
  const full = rules.length >= TRIGGER_LIMIT;
  const update = (id: string, patch: Partial<TriggerRule>) => setRules(rules.map(rule => rule.id === id ? { ...rule, ...patch } : rule));
  const time = (at: number) => new Date(at).toLocaleTimeString();

  return (
    <section aria-labelledby="settings-triggers" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="settings-triggers" className={sectionTitle}><Zap size={16} aria-hidden="true" />{t("settings_triggers")}</h2>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} className="accent-blue-600" />
            {t("trigger_master")}
          </label>
          <button type="button" className={button} disabled={full} onClick={() => setRules([...rules, newTriggerRule()])}>
            <Plus size={14} aria-hidden="true" />{t("trigger_add")}
          </button>
        </div>
      </div>
      <div className={`${card} space-y-3`}>
        <p className="text-xs text-slate-600 dark:text-slate-400">{t("settings_triggers_hint")}</p>
        {rules.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">{t("trigger_empty")}</p>}
        <ol className="space-y-2">
          {rules.map(rule => {
            const error = validateTriggerRule(rule);
            const errorId = `trigger-error-${rule.id}`;
            const macroMissing = rule.macroId !== null && !macros.some(macro => macro.id === rule.macroId);
            return (
              <li key={rule.id} className={`space-y-2 rounded-md border border-slate-200 p-2 dark:border-slate-800 ${enabled ? "" : "opacity-70"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <input type="checkbox" checked={rule.enabled} onChange={event => update(rule.id, { enabled: event.target.checked })}
                    aria-label={t("trigger_enabled")} className="accent-blue-600" />
                  <input type="text" value={rule.pattern} maxLength={TRIGGER_PATTERN_MAX} spellCheck={false}
                    onChange={event => update(rule.id, { pattern: event.target.value })} placeholder={t("highlight_pattern")}
                    aria-label={t("highlight_pattern")} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
                    className={`min-w-0 flex-1 basis-48 font-mono ${field} ${error ? "border-red-500" : ""}`} />
                  <button type="button" aria-pressed={rule.caseSensitive} aria-label={t("highlight_case")} title={t("highlight_case")}
                    onClick={() => update(rule.id, { caseSensitive: !rule.caseSensitive })}
                    className={`rounded border px-1.5 py-0.5 font-mono text-xs ${rule.caseSensitive ? toggleOn : toggleOff}`}>Aa</button>
                  <button type="button" aria-pressed={rule.regex} aria-label={t("highlight_regex")} title={t("highlight_regex")}
                    onClick={() => update(rule.id, { regex: !rule.regex })}
                    className={`rounded border px-1.5 py-0.5 font-mono text-xs ${rule.regex ? toggleOn : toggleOff}`}>.*</button>
                  <button type="button" onClick={() => setRules(rules.filter(item => item.id !== rule.id))} aria-label={t("trigger_remove")} title={t("trigger_remove")}
                    className="rounded p-1.5 text-slate-600 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 dark:text-slate-300 dark:hover:bg-slate-800">
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                  {(["notify", "sound", "pauseScroll"] as const).map(action => (
                    <label key={action} className="flex items-center gap-1.5">
                      <input type="checkbox" checked={rule[action]} onChange={event => update(rule.id, { [action]: event.target.checked })} className="accent-blue-600" />
                      {t(`trigger_action_${action}` as LanguageKey)}
                    </label>
                  ))}
                  <label className="flex items-center gap-1.5">
                    {t("trigger_action_macro")}
                    <select value={rule.macroId ?? ""} onChange={event => update(rule.id, { macroId: event.target.value || null })} className={field}>
                      <option value="">{t("trigger_macro_none")}</option>
                      {macroMissing && <option value={rule.macroId!}>{t("trigger_macro_missing")}</option>}
                      {macros.map(macro => <option key={macro.id} value={macro.id}>{macro.name}</option>)}
                    </select>
                  </label>
                  <label className="flex items-center gap-1.5">
                    {t("trigger_cooldown")}
                    <input type="number" min={TRIGGER_COOLDOWN_MIN_MS / 1000} max={TRIGGER_COOLDOWN_MAX_MS / 1000} step={1}
                      value={rule.cooldownMs / 1000} onChange={event => update(rule.id, { cooldownMs: Math.round(Number(event.target.value) * 1000) })}
                      className={`w-20 ${field}`} />
                  </label>
                  <label className="flex items-center gap-1.5">
                    {t("trigger_max")}
                    <input type="number" min={1} max={TRIGGER_FIRES_MAX} step={1} value={rule.maxPerSession}
                      onChange={event => update(rule.id, { maxPerSession: Number(event.target.value) })} className={`w-20 ${field}`} />
                  </label>
                </div>
                {error && <p id={errorId} role="alert" className="text-xs text-red-600 dark:text-red-400">{t(`trigger_error_${error}` as LanguageKey)}</p>}
              </li>
            );
          })}
        </ol>
        {full && <p className="text-xs text-slate-600 dark:text-slate-400">{t("trigger_limit")}</p>}
        <div>
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">{t("trigger_log")}</h3>
          {log.length === 0
            ? <p className="text-xs text-slate-600 dark:text-slate-400">{t("trigger_log_empty")}</p>
            : <ol className="mt-1 max-h-40 space-y-0.5 overflow-y-auto font-mono text-xs text-slate-700 dark:text-slate-300">
                {log.map((fire, index) => (
                  <li key={`${fire.at}-${index}`} className="truncate" title={fire.line}>
                    <span className="text-slate-500">{time(fire.at)}</span> <span className="font-semibold">{fire.pattern}</span> {fire.line}
                  </li>
                ))}
              </ol>}
        </div>
      </div>
    </section>
  );
}
