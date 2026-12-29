import { useState } from "react";
import { Binary, Plus, Trash2 } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useSettingsStore } from "../../stores/settingsStore";
import { useLanguage } from "../../hooks/useLanguage";
import type { LanguageKey } from "../../i18n/translations";
import { ChecksumPicker } from "../ui/ChecksumPicker";
import {
  FIELD_TYPES, FRAME_FIELD_LIMIT, FRAME_MAX_LENGTH, FRAME_MODES, FRAME_NAME_MAX, FRAME_PROFILE_LIMIT,
  fieldSize, newFrameField, newFrameProfile, sanitizeFrameProfiles, validateFrameProfile,
  type FrameField, type FrameProfile,
} from "../../lib/serialFrames";

const sectionTitle = "flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200";
const card = "rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900";
const button = "inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800";
const field = "rounded border border-slate-300 bg-white px-1.5 py-1 text-xs placeholder:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:placeholder:text-slate-400";
const iconButton = "rounded p-1.5 text-slate-600 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 dark:text-slate-300 dark:hover:bg-slate-800";

/** Número inteiro de um campo de formulário, limitado; vazio volta ao mínimo. */
const int = (text: string, min: number, max: number) => Math.min(max, Math.max(min, Math.trunc(Number(text) || 0)));

function NumberInput({ label, value, min, max, onChange, step }: {
  label: string; value: number; min: number; max: number; step?: string; onChange: (value: number) => void;
}) {
  return (
    <label className="flex items-center gap-1">
      {label}
      <input type="number" className={`${field} w-20`} value={value} min={min} max={max} step={step ?? "1"}
        onChange={event => onChange(step ? Number(event.target.value) : int(event.target.value, min, max))} />
    </label>
  );
}

/** Perfis de quadro usados pelo painel "Quadros" do terminal e pelo plotter. */
export function FrameProfilesSection() {
  const { rawProfiles, setProfiles } = useSettingsStore(useShallow(state => ({
    rawProfiles: state.frameProfiles,
    setProfiles: state.setFrameProfiles,
  })));
  const { t } = useLanguage();
  const [importText, setImportText] = useState<string>();
  const [status, setStatus] = useState<{ tone: "ok" | "error"; text: string }>();
  const profiles = sanitizeFrameProfiles(rawProfiles);
  const full = profiles.length >= FRAME_PROFILE_LIMIT;
  const update = (id: string, patch: Partial<FrameProfile>) => setProfiles(profiles.map(item => item.id === id ? { ...item, ...patch } : item));
  const updateField = (profile: FrameProfile, index: number, patch: Partial<FrameField>) =>
    update(profile.id, { fields: profile.fields.map((item, position) => position === index ? { ...item, ...patch } : item) });

  async function exportProfiles() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(profiles, null, 2));
      setStatus({ tone: "ok", text: t("frames_exported") });
    } catch {
      setStatus({ tone: "error", text: t("spy_copy_failed") });
    }
  }

  function importProfiles() {
    try {
      const parsed: unknown = JSON.parse(importText ?? "");
      const incoming = sanitizeFrameProfiles(Array.isArray(parsed) ? parsed : [parsed]);
      // Novos ids: importar não substitui perfis existentes.
      const fresh = incoming.map(profile => ({ ...profile, id: newFrameProfile().id }));
      const room = FRAME_PROFILE_LIMIT - profiles.length;
      setProfiles([...profiles, ...fresh.slice(0, room)]);
      setStatus({
        tone: fresh.length > room ? "error" : "ok",
        text: `${t("frames_imported")} ${Math.min(room, fresh.length)}${fresh.length > room ? ` · ${t("frames_import_limit")} ${fresh.length - room}` : ""}`,
      });
      setImportText(undefined);
    } catch {
      setStatus({ tone: "error", text: t("frames_import_invalid") });
    }
  }

  return (
    <section aria-labelledby="settings-frames" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="settings-frames" className={sectionTitle}><Binary size={16} aria-hidden="true" />{t("settings_frames")}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} disabled={!profiles.length} onClick={() => void exportProfiles()}>{t("frames_export")}</button>
          <button type="button" className={button} disabled={full} onClick={() => setImportText(importText === undefined ? "" : undefined)}>{t("frames_import")}</button>
          <button type="button" className={button} disabled={full} onClick={() => setProfiles([...profiles, newFrameProfile(`${t("frames_profile")} ${profiles.length + 1}`)])}>
            <Plus size={14} aria-hidden="true" />{t("frames_add")}
          </button>
        </div>
      </div>
      <div className={`${card} space-y-3`}>
        <p className="text-xs text-slate-600 dark:text-slate-400">{t("settings_frames_hint")}</p>
        {status && <p role="status" className={`text-xs ${status.tone === "ok" ? "text-emerald-700 dark:text-emerald-400" : "text-amber-800 dark:text-amber-300"}`}>{status.text}</p>}
        {importText !== undefined && (
          <div className="space-y-2">
            <textarea value={importText} onChange={event => setImportText(event.target.value)} rows={5} spellCheck={false}
              aria-label={t("frames_import")} placeholder={t("frames_import_placeholder")} className={`${field} w-full font-mono`} />
            <button type="button" className={button} disabled={!importText.trim()} onClick={importProfiles}>{t("frames_import_apply")}</button>
          </div>
        )}
        {profiles.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">{t("frames_empty")}</p>}
        <ol className="space-y-2">
          {profiles.map(profile => {
            const error = validateFrameProfile(profile);
            const errorId = `frame-error-${profile.id}`;
            const multiByte = (item: FrameField) => fieldSize(item) > 1 && item.type !== "hex" && item.type !== "text";
            return (
              <li key={profile.id} className="space-y-2 rounded-md border border-slate-200 p-2 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <input type="text" value={profile.name} maxLength={FRAME_NAME_MAX} aria-label={t("frames_name")} placeholder={t("frames_name")}
                    aria-invalid={error === "name" ? true : undefined} aria-describedby={error ? errorId : undefined}
                    onChange={event => update(profile.id, { name: event.target.value })} className={`${field} min-w-0 flex-1 basis-40`} />
                  <label className="flex items-center gap-1">
                    {t("frames_mode")}
                    <select className={field} value={profile.mode} onChange={event => update(profile.id, { mode: event.target.value as FrameProfile["mode"] })}>
                      {FRAME_MODES.map(mode => <option key={mode} value={mode}>{t(`frames_mode_${mode}` as LanguageKey)}</option>)}
                    </select>
                  </label>
                  <button type="button" onClick={() => setProfiles(profiles.filter(item => item.id !== profile.id))}
                    aria-label={`${t("frames_remove")} · ${profile.name}`} title={t("frames_remove")} className={iconButton}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                  <label className="flex items-center gap-1">
                    {t(profile.mode === "length" ? "frames_sync" : "frames_start")}
                    <input type="text" value={profile.start} spellCheck={false} placeholder="AA 55" onChange={event => update(profile.id, { start: event.target.value })}
                      aria-invalid={error === "start" ? true : undefined} className={`${field} w-28 font-mono`} />
                  </label>
                  {profile.mode === "delimiter" && (
                    <label className="flex items-center gap-1">
                      {t("frames_end")}
                      <input type="text" value={profile.end} spellCheck={false} placeholder="0D 0A" onChange={event => update(profile.id, { end: event.target.value })}
                        aria-invalid={error === "end" ? true : undefined} className={`${field} w-28 font-mono`} />
                    </label>
                  )}
                  {profile.mode === "fixed" && (
                    <NumberInput label={t("frames_length")} value={profile.length} min={1} max={FRAME_MAX_LENGTH} onChange={length => update(profile.id, { length })} />
                  )}
                  {profile.mode === "length" && <>
                    <NumberInput label={t("frames_length_offset")} value={profile.lengthOffset} min={0} max={FRAME_MAX_LENGTH} onChange={lengthOffset => update(profile.id, { lengthOffset })} />
                    <label className="flex items-center gap-1">
                      {t("frames_length_size")}
                      <select className={field} value={profile.lengthSize} onChange={event => update(profile.id, { lengthSize: event.target.value === "2" ? 2 : 1 })}>
                        <option value="1">1 B</option><option value="2">2 B</option>
                      </select>
                    </label>
                    {profile.lengthSize === 2 && (
                      <label className="flex items-center gap-1">
                        <input type="checkbox" checked={profile.lengthLittleEndian} onChange={event => update(profile.id, { lengthLittleEndian: event.target.checked })} />
                        {t("frames_little_endian")}
                      </label>
                    )}
                    <NumberInput label={t("frames_length_adjust")} value={profile.lengthAdjust} min={-FRAME_MAX_LENGTH} max={FRAME_MAX_LENGTH} onChange={lengthAdjust => update(profile.id, { lengthAdjust })} />
                  </>}
                  <NumberInput label={t("frames_max_length")} value={profile.maxLength} min={1} max={FRAME_MAX_LENGTH} onChange={maxLength => update(profile.id, { maxLength })} />
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                  <span className="flex items-center gap-1">{t("frames_checksum")}
                    <ChecksumPicker value={profile.checksum} onChange={checksum => update(profile.id, { checksum })} compact />
                  </span>
                  {profile.checksum && (
                    <NumberInput label={t("frames_checksum_from")} value={profile.checksumFrom} min={0} max={FRAME_MAX_LENGTH} onChange={checksumFrom => update(profile.id, { checksumFrom })} />
                  )}
                </div>
                <table className="w-full text-xs">
                  <caption className="sr-only">{t("frames_fields")} · {profile.name}</caption>
                  {profile.fields.length > 0 && (
                    <thead className="text-left text-slate-600 dark:text-slate-400">
                      <tr>
                        <th className="font-medium">{t("frames_field_name")}</th><th className="font-medium">{t("frames_field_offset")}</th>
                        <th className="font-medium">{t("frames_field_type")}</th><th className="font-medium">{t("frames_field_size")}</th>
                        <th className="font-medium">LE</th><th className="font-medium">{t("frames_field_scale")}</th>
                        <th className="font-medium">{t("frames_field_add")}</th><th className="font-medium">{t("frames_field_unit")}</th><th />
                      </tr>
                    </thead>
                  )}
                  <tbody>
                    {profile.fields.map((item, index) => (
                      <tr key={index}>
                        <td><input type="text" value={item.name} maxLength={FRAME_NAME_MAX} aria-label={t("frames_field_name")} className={`${field} w-28`}
                          onChange={event => updateField(profile, index, { name: event.target.value })} /></td>
                        <td><input type="number" value={item.offset} min={0} max={FRAME_MAX_LENGTH} aria-label={t("frames_field_offset")} className={`${field} w-16`}
                          onChange={event => updateField(profile, index, { offset: int(event.target.value, 0, FRAME_MAX_LENGTH) })} /></td>
                        <td><select value={item.type} aria-label={t("frames_field_type")} className={field}
                          onChange={event => updateField(profile, index, { type: event.target.value as FrameField["type"] })}>
                          {FIELD_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                        </select></td>
                        <td>{item.type === "hex" || item.type === "text"
                          ? <input type="number" value={item.size} min={1} max={FRAME_MAX_LENGTH} aria-label={t("frames_field_size")} className={`${field} w-16`}
                              onChange={event => updateField(profile, index, { size: int(event.target.value, 1, FRAME_MAX_LENGTH) })} />
                          : <span className="px-1.5 text-slate-600 dark:text-slate-400">{fieldSize(item)}</span>}</td>
                        <td>{multiByte(item) && <input type="checkbox" checked={item.littleEndian} aria-label={t("frames_little_endian")}
                          onChange={event => updateField(profile, index, { littleEndian: event.target.checked })} />}</td>
                        <td><input type="number" step="any" value={item.scale} aria-label={t("frames_field_scale")} className={`${field} w-16`} disabled={item.type === "hex" || item.type === "text"}
                          onChange={event => updateField(profile, index, { scale: Number.isFinite(Number(event.target.value)) ? Number(event.target.value) : 1 })} /></td>
                        <td><input type="number" step="any" value={item.add} aria-label={t("frames_field_add")} className={`${field} w-16`} disabled={item.type === "hex" || item.type === "text"}
                          onChange={event => updateField(profile, index, { add: Number.isFinite(Number(event.target.value)) ? Number(event.target.value) : 0 })} /></td>
                        <td><input type="text" value={item.unit} maxLength={12} aria-label={t("frames_field_unit")} className={`${field} w-14`}
                          onChange={event => updateField(profile, index, { unit: event.target.value })} /></td>
                        <td><button type="button" aria-label={`${t("frames_field_remove")} · ${item.name}`} title={t("frames_field_remove")} className={iconButton}
                          onClick={() => update(profile.id, { fields: profile.fields.filter((_, position) => position !== index) })}>
                          <Trash2 size={12} aria-hidden="true" />
                        </button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button type="button" className={button} disabled={profile.fields.length >= FRAME_FIELD_LIMIT}
                  onClick={() => {
                    const last = profile.fields.at(-1);
                    update(profile.id, { fields: [...profile.fields, newFrameField(last ? last.offset + fieldSize(last) : 0)] });
                  }}>
                  <Plus size={12} aria-hidden="true" />{t("frames_field_add_button")}
                </button>
                {error && <p id={errorId} role="alert" className="text-xs text-red-600 dark:text-red-400">{t(`frames_error_${error}` as LanguageKey)}</p>}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
