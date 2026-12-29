import { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useLanguage } from "../../hooks/useLanguage";
import { useSettingsStore } from "../../stores/settingsStore";
import { formatHex } from "../../lib/checksum";
import { type DecodedFrame, type FrameStats, FrameDecoder, sanitizeFrameProfiles, validateFrameProfile } from "../../lib/serialFrames";
import { listenSafely } from "../../lib/serialPresentation";

/** Quadros mantidos na tabela; os mais antigos saem e são contados. */
export const FRAME_PANEL_LIMIT = 200;

const control = "rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1";

function formatValue(value: number | string | undefined) {
  if (value === undefined) return "—";
  if (typeof value === "string") return value;
  return Number.isInteger(value) ? String(value) : value.toPrecision(6).replace(/\.?0+$/, "");
}

/** Quadros decodificados do fluxo Serial recebido enquanto o painel está aberto. */
export function FramePanel() {
  const { t, language } = useLanguage();
  const rawProfiles = useSettingsStore(state => state.frameProfiles);
  const setActivityMode = useSettingsStore(state => state.setActivityMode);
  const profiles = useMemo(() => sanitizeFrameProfiles(rawProfiles).filter(profile => !validateFrameProfile(profile)), [rawProfiles]);
  const [selectedId, setSelectedId] = useState<string>();
  const profile = profiles.find(item => item.id === selectedId) ?? profiles[0];
  const [view, setView] = useState<{ frames: DecodedFrame[]; dropped: number; stats: FrameStats; pending: number }>();
  const [paused, setPaused] = useState<typeof view>();
  const [error, setError] = useState("");
  const resetRef = useRef<() => void>();
  // Recria o decodificador quando o perfil (ou sua definição) muda.
  const profileKey = profile ? JSON.stringify(profile) : "";

  useEffect(() => {
    setView(undefined);
    setPaused(undefined);
    if (!profile) return;
    let decoder = new FrameDecoder(profile);
    let frames: DecodedFrame[] = [];
    let dropped = 0;
    let dirty = true;
    let active = true;
    resetRef.current = () => { decoder = new FrameDecoder(profile); frames = []; dropped = 0; dirty = true; };
    const stop = listenSafely<{ payload: number[] }>(
      callback => listen<number[]>("serial-data", callback),
      event => {
        const out = decoder.push(new Uint8Array(event.payload));
        if (!out.length && !decoder.pending) return;
        frames.push(...out);
        if (frames.length > FRAME_PANEL_LIMIT) {
          dropped += frames.length - FRAME_PANEL_LIMIT;
          frames = frames.slice(-FRAME_PANEL_LIMIT);
        }
        dirty = true;
      },
      cause => { if (active) setError(String(cause)); },
    );
    const timer = setInterval(() => {
      if (!dirty) return;
      dirty = false;
      setView({ frames: frames.slice(), dropped, stats: { ...decoder.stats }, pending: decoder.pending });
    }, 200);
    return () => { active = false; clearInterval(timer); stop(); resetRef.current = undefined; };
  }, [profileKey]);

  function openSettings() {
    setActivityMode("SETTINGS");
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById("settings-frames")?.scrollIntoView({ block: "start" })));
  }

  const shown = paused ?? view;
  const stats = shown?.stats;
  const time = (ms: number) => new Date(ms).toLocaleTimeString(language, { hour12: false }) + "." + String(ms % 1000).padStart(3, "0");

  return (
    <section aria-label={t("frames_panel")} className="shrink-0 border-t border-slate-200 dark:border-slate-800 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <label className="flex items-center gap-1">
          {t("frames_profile")}
          <select className={control} value={profile?.id ?? ""} disabled={!profiles.length} onChange={event => setSelectedId(event.target.value)}>
            {!profiles.length && <option value="">—</option>}
            {profiles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <button type="button" className={control} onClick={openSettings}>{t("frames_edit_profiles")}</button>
        <button type="button" className={control} aria-pressed={!!paused} disabled={!view} onClick={() => setPaused(paused ? undefined : view)}>
          {paused ? t("analyzer_resume") : t("analyzer_pause")}
        </button>
        <button type="button" className={control} disabled={!view} onClick={() => { setPaused(undefined); resetRef.current?.(); }}>{t("spy_clear")}</button>
        {stats && (
          <span className="text-slate-600 dark:text-slate-400" role="status">
            {t("frames_ok")} {stats.frames.toLocaleString(language)}
            {` · ${t("frames_bad_checksum")} ${stats.badChecksum.toLocaleString(language)}`}
            {` · ${t("frames_discarded")} ${stats.discarded.toLocaleString(language)} B`}
            {!!stats.invalidLength && ` · ${t("frames_invalid_length")} ${stats.invalidLength.toLocaleString(language)}`}
            {!!stats.overlong && ` · ${t("frames_overlong")} ${stats.overlong.toLocaleString(language)}`}
            {!!shown?.pending && ` · ${t("frames_pending")} ${shown.pending} B`}
            {!!shown?.dropped && ` · ${t("frames_dropped")} ${FRAME_PANEL_LIMIT}: ${shown.dropped.toLocaleString(language)}`}
          </span>
        )}
      </div>
      {error && <p role="alert" className="text-red-600 dark:text-red-400">{error}</p>}
      {!profile ? (
        <p className="py-2 text-slate-600 dark:text-slate-400">{t(rawProfiles.length ? "frames_no_valid_profile" : "frames_no_profile")}</p>
      ) : !shown?.frames.length ? (
        <p className="py-2 text-slate-600 dark:text-slate-400">{t("frames_waiting")}</p>
      ) : (
        <div className="mt-2 max-h-56 overflow-auto rounded border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left">
            <caption className="sr-only">{t("frames_panel")} · {profile.name}</caption>
            <thead className="sticky top-0 bg-slate-100 text-slate-600 dark:bg-slate-900 dark:text-slate-400">
              <tr>
                <th className="px-2 py-1 font-medium">#</th>
                <th className="px-2 py-1 font-medium">{t("analyzer_time")}</th>
                <th className="px-2 py-1 font-medium">{t("frames_checksum")}</th>
                {profile.fields.map((field, index) => <th key={index} className="px-2 py-1 font-medium font-mono">{field.name}{field.unit && ` (${field.unit})`}</th>)}
                <th className="px-2 py-1 font-medium">HEX</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {[...shown.frames].reverse().map(frame => (
                <tr key={frame.index} className={`border-t border-slate-100 dark:border-slate-800 ${frame.ok ? "" : "bg-amber-50 dark:bg-amber-950/30"}`}>
                  <td className="px-2 py-0.5 text-slate-600 dark:text-slate-400">{frame.index}</td>
                  <td className="px-2 py-0.5 whitespace-nowrap">{time(frame.at)}</td>
                  <td className={`px-2 py-0.5 ${frame.ok ? "text-emerald-700 dark:text-emerald-400" : "text-amber-800 dark:text-amber-300"}`}>
                    {profile.checksum ? (frame.ok ? t("frames_check_ok") : t("frames_check_bad")) : "—"}
                  </td>
                  {frame.values.map((value, index) => <td key={index} className="px-2 py-0.5 tabular-nums">{formatValue(value.value)}</td>)}
                  <td className="px-2 py-0.5 break-all text-slate-600 dark:text-slate-400">{formatHex(frame.bytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
