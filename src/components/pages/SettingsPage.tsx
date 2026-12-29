import { useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { CheckCircle2, Contrast, ExternalLink, Github, Info, Laptop, Monitor, Moon, SlidersHorizontal, Sun, Terminal, Globe, RotateCcw } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { version } from "../../../src-tauri/tauri.conf.json";
import { DISPLAY_DEFAULTS, effectiveHighContrast, useSettingsStore, type ThemePreference } from "../../stores/settingsStore";
import { ThemePreview } from "../ui/ThemePreview";
import { useLanguage } from "../../hooks/useLanguage";
import type { LanguageKey } from "../../i18n/translations";
import { ModalDialog } from "../ui/ModalDialog";
import { HighlightRulesSection } from "./HighlightRulesSection";
import { TriggerRulesSection } from "./TriggerRulesSection";
import { FrameProfilesSection } from "./FrameProfilesSection";

const PRODUCT_NAME = "SerialHub";
const REPOSITORY_URL = "https://github.com/WigoWigo10/SerialHub";
// Ícones empacotados localmente (sem requisição a terceiros; funcionam offline).
const TECHNOLOGIES = [
  { name: "Rust", icon: new URL("../../assets/settings/rust.svg", import.meta.url).href, style: "border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-800/50 dark:bg-orange-900/20 dark:text-orange-300" },
  { name: "Tauri", icon: new URL("../../assets/settings/tauri.svg", import.meta.url).href, style: "border-teal-200 bg-teal-50 text-teal-800 dark:border-teal-800/50 dark:bg-teal-900/20 dark:text-teal-300" },
  { name: "React", icon: new URL("../../assets/settings/react.svg", import.meta.url).href, style: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/50 dark:bg-sky-900/20 dark:text-sky-300" },
  { name: "TypeScript", icon: new URL("../../assets/settings/typescript.svg", import.meta.url).href, style: "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800/50 dark:bg-blue-900/20 dark:text-blue-300" },
];

const sectionTitle = "flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200";
const card = "rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900";
const optionBase = "relative flex cursor-pointer items-center gap-3 rounded-lg border-2 p-3 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-500 motion-safe:transition-colors";
const optionOn = "border-blue-600 bg-blue-50 dark:border-blue-400 dark:bg-blue-950/40";
const optionOff = "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700";
const secondaryButton = "rounded-md border border-slate-300 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800";

const themes: { value: ThemePreference; label: LanguageKey; icon: ReactNode }[] = [
  { value: "dark", label: "dark_mode", icon: <Moon size={16} aria-hidden="true" /> },
  { value: "light", label: "light_mode", icon: <Sun size={16} aria-hidden="true" /> },
  { value: "system", label: "settings_theme_system", icon: <Monitor size={16} aria-hidden="true" /> },
];

const languages = [
  { value: "pt-BR", flag: new URL("../../assets/settings/flag-br.svg", import.meta.url).href, label: "Português (Brasil)" },
  { value: "en-US", flag: new URL("../../assets/settings/flag-us.svg", import.meta.url).href, label: "English (US)" },
  { value: "es", flag: new URL("../../assets/settings/flag-es.svg", import.meta.url).href, label: "Español" },
] as const;

function Choice({ name, checked, onSelect, children }: { name: string; checked: boolean; onSelect: () => void; children: ReactNode }) {
  return (
    <label className={`${optionBase} ${checked ? optionOn : optionOff}`}>
      <input type="radio" name={name} checked={checked} onChange={onSelect} className="sr-only" />
      {children}
      {checked && <CheckCircle2 size={18} className="ml-auto shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />}
    </label>
  );
}

export function SettingsPage() {
  const settings = useSettingsStore(useShallow(state => ({
    themePreference: state.themePreference,
    setThemePreference: state.setThemePreference,
    highContrast: state.highContrast,
    systemPrefersContrast: state.systemPrefersContrast,
    setHighContrast: state.setHighContrast,
    language: state.language,
    setLanguage: state.setLanguage,
    viewMode: state.viewMode,
    setViewMode: state.setViewMode,
    localEcho: state.localEcho,
    toggleLocalEcho: state.toggleLocalEcho,
    showTimestamp: state.showTimestamp,
    toggleTimestamp: state.toggleTimestamp,
    autoReconnect: state.autoReconnect,
    setAutoReconnect: state.setAutoReconnect,
    resetDisplayPreferences: state.resetDisplayPreferences,
  })));
  const { t } = useLanguage();
  const [confirmReset, setConfirmReset] = useState(false);
  const [linkFailed, setLinkFailed] = useState(false);
  const atDefaults = settings.viewMode === DISPLAY_DEFAULTS.viewMode && settings.localEcho === DISPLAY_DEFAULTS.localEcho
    && settings.showTimestamp === DISPLAY_DEFAULTS.showTimestamp;

  const contrastOn = effectiveHighContrast(settings);

  function selectTheme(value: ThemePreference) {
    const systemDark = typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches;
    settings.setThemePreference(value, systemDark);
  }

  async function openRepository() {
    setLinkFailed(false);
    try {
      await openUrl(REPOSITORY_URL);
    } catch {
      setLinkFailed(true);
    }
  }

  return (
    <div className="h-full flex-1 overflow-y-auto bg-slate-50 text-slate-800 dark:bg-slate-950 dark:text-slate-200">
      <div className="mx-auto max-w-4xl space-y-6 p-6">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-semibold text-slate-900 dark:text-slate-100">
              <SlidersHorizontal className="text-blue-600 dark:text-blue-400" size={22} aria-hidden="true" />
              {t("settings_title")}
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t("settings_subtitle")}</p>
          </div>
          <span className="rounded-full border border-slate-300 bg-white px-3 py-1 font-mono text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
            <span className="sr-only">{t("settings_version")} </span>v{version}
          </span>
        </header>

        <section aria-labelledby="settings-theme" className="space-y-3">
          <h2 id="settings-theme" className={sectionTitle}><Laptop size={16} aria-hidden="true" />{t("appearance")}</h2>
          <div role="radiogroup" aria-labelledby="settings-theme" className="grid gap-3 sm:grid-cols-3">
            {themes.map(option => (
              <Choice key={option.value} name="settings-theme" checked={settings.themePreference === option.value} onSelect={() => selectTheme(option.value)}>
                <ThemePreview mode={option.value} contrast={contrastOn} />
                <span className="flex items-center gap-1.5 text-sm font-medium">{option.icon}{t(option.label)}</span>
              </Choice>
            ))}
          </div>
          {settings.themePreference === "system" && <p className="text-xs text-slate-600 dark:text-slate-400">{t("settings_theme_system_hint")}</p>}
          <div className={`${card} flex flex-wrap items-start justify-between gap-3`}>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" role="switch" checked={contrastOn} aria-checked={contrastOn} aria-describedby="settings-contrast-hint"
                onChange={() => settings.setHighContrast(!contrastOn)} className="mt-0.5 accent-blue-600" />
              <span className="flex items-center gap-1.5 font-medium"><Contrast size={16} aria-hidden="true" />{t("settings_high_contrast")}</span>
            </label>
            {settings.highContrast !== null && (
              <button type="button" onClick={() => settings.setHighContrast(null)} className={`${secondaryButton} px-2 py-1 text-xs`}>
                {t("settings_high_contrast_follow")}
              </button>
            )}
            <p id="settings-contrast-hint" className="w-full text-xs text-slate-600 dark:text-slate-400">
              {t("settings_high_contrast_hint")}{" "}
              {settings.highContrast === null && t(settings.systemPrefersContrast ? "settings_high_contrast_system_on" : "settings_high_contrast_system_off")}
            </p>
          </div>
        </section>

        <section aria-labelledby="settings-language" className="space-y-3">
          <h2 id="settings-language" className={sectionTitle}><Globe size={16} aria-hidden="true" />{t("region_language")}</h2>
          <div role="radiogroup" aria-labelledby="settings-language" className="grid gap-3 sm:grid-cols-3">
            {languages.map(option => (
              <Choice key={option.value} name="settings-language" checked={settings.language === option.value} onSelect={() => settings.setLanguage(option.value)}>
                <img src={option.flag} alt="" aria-hidden="true" className="h-8 w-8 shrink-0 rounded-full shadow-sm" />
                <span lang={option.value} className="text-sm font-medium">{option.label}</span>
              </Choice>
            ))}
          </div>
        </section>

        <section aria-labelledby="settings-display" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="settings-display" className={sectionTitle}><Terminal size={16} aria-hidden="true" />{t("settings_display")}</h2>
            <button type="button" disabled={atDefaults} onClick={() => setConfirmReset(true)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium ${secondaryButton}`}>
              <RotateCcw size={14} aria-hidden="true" />{t("settings_reset")}
            </button>
          </div>
          <div className={`${card} grid gap-4 sm:grid-cols-2`}>
            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold text-slate-700 dark:text-slate-300">{t("settings_monitor_view")}</legend>
              <div className="flex gap-2">
                {(["ASCII", "HEX"] as const).map(mode => (
                  <label key={mode} className={`flex-1 cursor-pointer rounded-md border-2 px-3 py-1.5 text-center text-xs font-semibold focus-within:outline focus-within:outline-2 focus-within:outline-blue-500 ${settings.viewMode === mode ? optionOn : optionOff}`}>
                    <input type="radio" name="settings-view-mode" className="sr-only" checked={settings.viewMode === mode} onChange={() => settings.setViewMode(mode)} />
                    {mode}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={settings.localEcho} onChange={settings.toggleLocalEcho} className="mt-0.5 accent-blue-600" />
              <span>{t("settings_local_echo")}<span className="block text-xs text-slate-600 dark:text-slate-400">{t("settings_local_echo_hint")}</span></span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={settings.showTimestamp} onChange={settings.toggleTimestamp} className="mt-0.5 accent-blue-600" />
              <span>{t("settings_timestamp")}<span className="block text-xs text-slate-600 dark:text-slate-400">{t("settings_timestamp_hint")}</span></span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={settings.autoReconnect} onChange={event => settings.setAutoReconnect(event.target.checked)} className="mt-0.5 accent-blue-600" />
              <span>{t("settings_auto_reconnect")}<span className="block text-xs text-slate-600 dark:text-slate-400">{t("settings_auto_reconnect_hint")}</span></span>
            </label>
          </div>
        </section>

        <HighlightRulesSection />

        <TriggerRulesSection />

        <FrameProfilesSection />

        <section aria-labelledby="settings-about" className="space-y-3">
          <h2 id="settings-about" className={sectionTitle}><Info size={16} aria-hidden="true" />{t("about")}</h2>
          <div className={`${card} space-y-3`}>
            <p className="text-base font-semibold text-slate-900 dark:text-slate-100">{PRODUCT_NAME}</p>
            <p className="max-w-2xl text-sm leading-relaxed text-slate-600 dark:text-slate-400">{t("about_description")}</p>
            <ul aria-label={t("settings_built_with")} className="flex flex-wrap gap-2">
              {TECHNOLOGIES.map(tech => (
                <li key={tech.name} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${tech.style}`}>
                  <img src={tech.icon} alt="" aria-hidden="true" className="h-4 w-4" />{tech.name}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => void openRepository()}
                className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold ${secondaryButton}`}>
                <Github size={16} aria-hidden="true" />
                {t("visit_repo")}
                <ExternalLink size={12} aria-hidden="true" />
              </button>
              {linkFailed && <p role="alert" className="break-all text-xs text-red-700 dark:text-red-300">{t("settings_link_failed")} {REPOSITORY_URL}</p>}
            </div>
          </div>
        </section>
      </div>

      {confirmReset && (
        <ModalDialog labelledBy="settings-reset-title" onClose={() => setConfirmReset(false)}>
          <h2 id="settings-reset-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">{t("settings_reset_title")}</h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{t("settings_reset_body")}</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmReset(false)} className={`px-3 py-1.5 text-sm ${secondaryButton}`}>{t("settings_cancel")}</button>
            <button type="button" onClick={() => { settings.resetDisplayPreferences(); setConfirmReset(false); }}
              className="rounded-md bg-blue-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500">{t("settings_reset_confirm")}</button>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
