import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useLanguage } from "../../hooks/useLanguage";
import { formatAxisNumber, formatClock } from "../../lib/mqttChartFormat";
import {
  ANALYZER_WINDOWS, type AnalyzerWindow, type NumericSample, SerialAnalyzerBuffer, samplesToCsv,
} from "../../lib/serialAnalyzer";
import { listenSafely } from "../../lib/serialPresentation";
import { FrameDecoder, frameSeriesName, sanitizeFrameProfiles, validateFrameProfile } from "../../lib/serialFrames";
import { useSettingsStore } from "../../stores/settingsStore";
import { HelpButton } from "../ui/HelpButton";

const MAX_SERIES = 8;
/**
 * Paletas por tema, derivadas de Okabe-Ito (distinguíveis nas deficiências de
 * cor mais comuns) e ajustadas para >= 4,5:1 contra o fundo do painel em cada
 * tema (linhas e pontos pedem 3:1; a folga cobre o alto contraste).
 */
const SERIES_COLORS = {
  light: ["#0072B2", "#B35C00", "#00805C", "#A8467F", "#C2410C", "#6D28D9", "#7A6A00", "#57534E"],
  dark: ["#56B4E9", "#E69F00", "#2BC79A", "#E58AC0", "#FF8A5C", "#C4B5FD", "#F0E442", "#BDBDBD"],
} as const;
/** Points drawn per series; longer windows are thinned for rendering only. */
const MAX_DRAWN = 1000;

type Snapshot = ReturnType<SerialAnalyzerBuffer["snapshot"]>;

function thin(samples: readonly NumericSample[]) {
  if (samples.length <= MAX_DRAWN) return samples;
  const step = samples.length / MAX_DRAWN;
  const out: NumericSample[] = [];
  for (let i = 0; i < MAX_DRAWN - 1; i++) out.push(samples[Math.floor(i * step)]);
  out.push(samples[samples.length - 1]);
  return out;
}

const inputClass = "rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 placeholder:text-slate-500 dark:placeholder:text-slate-400";

export function SerialAnalyzer() {
  const { t } = useLanguage();
  const buffer = useRef<SerialAnalyzerBuffer>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [frozen, setFrozen] = useState<Snapshot>();
  const [chosen, setChosen] = useState<string[] | undefined>();
  const [rightAxis, setRightAxis] = useState<string[]>([]);
  const [windowSize, setWindowSize] = useState<AnalyzerWindow>(300);
  const [xMode, setXMode] = useState<"line" | "time">("line");
  const [fixedScale, setFixedScale] = useState(false);
  const [yMin, setYMin] = useState("");
  const [yMax, setYMax] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const rawProfiles = useSettingsStore(state => state.frameProfiles);
  const palette = SERIES_COLORS[useSettingsStore(state => state.theme)];
  const profiles = useMemo(() => sanitizeFrameProfiles(rawProfiles).filter(item => !validateFrameProfile(item)), [rawProfiles]);
  // Origem das amostras: linhas de texto ou um perfil de quadro.
  const [sourceId, setSourceId] = useState("lines");
  const profile = profiles.find(item => item.id === sourceId);
  const sourceKey = profile ? JSON.stringify(profile) : "lines";

  useEffect(() => {
    const current = new SerialAnalyzerBuffer(windowSize);
    buffer.current = current;
    setSnapshot(undefined);
    setFrozen(undefined);
    setChosen(undefined);
    let dirty = false;
    const decoder = profile ? new FrameDecoder(profile) : undefined;
    const receive = (bytes: Uint8Array) => {
      if (!decoder || !profile) return current.receive(bytes);
      for (const frame of decoder.push(bytes)) {
        if (!frame.ok) continue;
        const fields = new Map<string, number>();
        for (const value of frame.values) if (typeof value.value === "number") fields.set(frameSeriesName(profile, value), value.value);
        current.addSample(fields);
      }
    };
    const stop = listenSafely<{ payload: number[] }>(
      callback => listen<number[]>("serial-data", callback),
      event => { receive(new Uint8Array(event.payload)); dirty = true; },
      cause => { if (buffer.current === current) setError(String(cause)); },
    );
    const timer = setInterval(() => {
      if (dirty) {
        dirty = false;
        setSnapshot(current.snapshot());
      }
    }, 200);
    return () => { buffer.current = undefined; clearInterval(timer); stop(); };
    // A janela atual é aplicada ao novo buffer; mudanças de janela usam setCapacity.
  }, [sourceKey]);

  const changeWindow = (size: AnalyzerWindow) => {
    setWindowSize(size);
    buffer.current?.setCapacity(size);
    if (buffer.current) setSnapshot(buffer.current.snapshot());
  };

  const shown = frozen ?? snapshot;
  const samples = shown?.samples ?? [];
  const names = new Set<string>();
  for (let i = samples.length - 1; i >= 0 && names.size < 64; i--) {
    for (const name of samples[i].fields.keys()) {
      names.add(name);
      if (names.size === 64) break;
    }
  }
  const fields = [...names];
  // Until the user picks, follow the first field seen.
  const series = (chosen ?? fields.slice(0, 1)).filter(name => names.has(name)).slice(0, MAX_SERIES);
  const colorOf = (name: string) => palette[(chosen ?? series).indexOf(name) % palette.length];
  const toggle = (name: string) => {
    const current = chosen ?? series;
    setChosen(current.includes(name) ? current.filter(item => item !== name)
      : current.length < MAX_SERIES ? [...current, name] : current);
  };
  const latest = (name: string) => {
    for (let i = samples.length - 1; i >= 0; i--) {
      const value = samples[i].fields.get(name);
      if (value !== undefined) return value;
    }
    return undefined;
  };

  // Recharts rows use generated keys so device names never become object properties.
  const data = thin(samples).map(sample => {
    const row: Record<string, number | null> = { x: xMode === "line" ? sample.line : sample.at };
    series.forEach((name, index) => { row[`s${index}`] = sample.fields.get(name) ?? null; });
    return row;
  });
  const hasRight = series.some(name => rightAxis.includes(name));
  const min = Number(yMin), max = Number(yMax);
  const fixedValid = fixedScale && yMin.trim() !== "" && yMax.trim() !== "" && Number.isFinite(min) && Number.isFinite(max) && min < max;
  const domain: [number | string, number | string] = fixedValid ? [min, max] : ["auto", "auto"];

  const exportCsv = async () => {
    setNotice("");
    try {
      const saved = await invoke<boolean>("save_text_file", {
        defaultName: `serialhub-plot-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`,
        content: samplesToCsv(samples, series.length ? series : fields),
      });
      if (!saved) return;
      setNotice(`${t("analyzer_exported")} ${samples.length}`);
    } catch (cause) {
      setError(String(cause));
    }
  };

  return (
    <section aria-label={t("serial_analyzer")} className="shrink-0 border-t border-slate-200 dark:border-slate-800 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <label className="flex items-center gap-1">
          {t("analyzer_source")}
          <select className={inputClass} value={profile ? profile.id : "lines"} onChange={event => setSourceId(event.target.value)}>
            <option value="lines">{t("analyzer_source_lines")}</option>
            {profiles.map(item => <option key={item.id} value={item.id}>{t("frames_profile")}: {item.name}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1">
          {t("analyzer_window")}
          <select className={inputClass} value={windowSize}
            onChange={event => changeWindow(Number(event.target.value) as AnalyzerWindow)}>
            {ANALYZER_WINDOWS.map(size => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1">
          {t("analyzer_x_axis")}
          <select className={inputClass} value={xMode} onChange={event => setXMode(event.target.value as "line" | "time")}>
            <option value="line">{t(profile ? "frames_frame" : "analyzer_line")}</option>
            <option value="time">{t("analyzer_time")}</option>
          </select>
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={fixedScale} onChange={event => setFixedScale(event.target.checked)} />
          {t("analyzer_fixed_scale")}
        </label>
        {fixedScale && <>
          <input aria-label={t("analyzer_y_min")} placeholder={t("analyzer_y_min")} className={`${inputClass} w-20`}
            inputMode="decimal" value={yMin} onChange={event => setYMin(event.target.value)} />
          <input aria-label={t("analyzer_y_max")} placeholder={t("analyzer_y_max")} className={`${inputClass} w-20`}
            inputMode="decimal" value={yMax} onChange={event => setYMax(event.target.value)} />
          {!fixedValid && <span className="text-amber-700 dark:text-amber-400">{t("analyzer_scale_invalid")}</span>}
        </>}
        <button type="button" aria-pressed={!!frozen} className={`${inputClass} ${frozen ? "bg-amber-100 dark:bg-amber-900/40" : ""}`}
          onClick={() => setFrozen(frozen ? undefined : snapshot)} disabled={!snapshot}>
          {frozen ? t("analyzer_resume") : t("analyzer_pause")}
        </button>
        <button type="button" className={inputClass} onClick={exportCsv} disabled={!samples.length}>
          {t("analyzer_export_csv")}
        </button>
        <HelpButton topic={t("serial_analyzer")} text={[
          { text: t("help_serial_analyzer") },
          { label: t("help_analyzer_formats"), text: t("help_serial_analyzer_example"), tone: "info" },
        ]} />
        <span className="text-slate-600 dark:text-slate-400">{t("analyzer_samples")} {samples.length}/{shown?.capacity ?? windowSize}
          {!!shown?.dropped && ` · ${t("analyzer_dropped")} ${shown.dropped}`}
          {!!shown?.overlong && ` · ${t("analyzer_overlong")} ${shown.overlong}`}
          {samples.length > MAX_DRAWN && ` · ${t("analyzer_thinned")} ${MAX_DRAWN}`}
        </span>
      </div>
      {fields.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 pt-1 text-xs" role="group" aria-label={t("analyzer_series")}>
          {fields.map(name => {
            const on = series.includes(name);
            const value = on ? latest(name) : undefined;
            return (
              <span key={name} className={`inline-flex items-center rounded border ${on ? "border-slate-400 dark:border-slate-500" : "border-slate-200 dark:border-slate-800 opacity-70"}`}>
                <button type="button" aria-pressed={on} className="flex items-center gap-1 px-1.5 py-0.5"
                  disabled={!on && series.length >= MAX_SERIES} onClick={() => toggle(name)}
                  title={!on && series.length >= MAX_SERIES ? t("analyzer_max_series") : undefined}>
                  <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: on ? colorOf(name) : "transparent", border: on ? undefined : "1px solid currentColor" }} />
                  <span className="max-w-40 truncate font-mono">{name}</span>
                  {value !== undefined && <span className="tabular-nums text-slate-600 dark:text-slate-400">{formatAxisNumber(value)}</span>}
                </button>
                {on && (
                  <button type="button" aria-pressed={rightAxis.includes(name)} title={t("analyzer_right_axis")}
                    aria-label={`${t("analyzer_right_axis")} · ${name}`}
                    className="border-l border-slate-300 dark:border-slate-700 px-1 py-0.5 font-mono"
                    onClick={() => setRightAxis(rightAxis.includes(name) ? rightAxis.filter(item => item !== name) : [...rightAxis, name])}>
                    {rightAxis.includes(name) ? "▶" : "◀"}
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      {notice && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">{notice}</p>}
      {series.length ? (
        <div className="h-48 min-w-0 pt-2" role="img" aria-label={`${t("serial_analyzer")} · ${series.join(", ")}`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data}>
              <XAxis dataKey="x" type="number" domain={["dataMin", "dataMax"]} tick={{ fontSize: 11 }}
                tickFormatter={value => xMode === "time" ? formatClock(Number(value)) : String(value)} />
              <YAxis yAxisId="left" width={58} tick={{ fontSize: 11 }} domain={domain} allowDataOverflow={fixedValid}
                tickFormatter={value => formatAxisNumber(Number(value))} />
              {hasRight && <YAxis yAxisId="right" orientation="right" width={58} tick={{ fontSize: 11 }}
                domain={["auto", "auto"]} tickFormatter={value => formatAxisNumber(Number(value))} />}
              <Tooltip labelFormatter={value => xMode === "time" ? formatClock(Number(value)) : `${t(profile ? "frames_frame" : "analyzer_line")} ${value}`} />
              {/* Texto da legenda neutro: a cor da série fica no ícone. */}
              <Legend wrapperStyle={{ fontSize: 11 }} formatter={value => <span className="text-slate-700 dark:text-slate-300">{value}</span>} />
              {series.map((name, index) => (
                <Line key={name} dataKey={`s${index}`} name={name} stroke={colorOf(name)} connectNulls
                  yAxisId={rightAxis.includes(name) ? "right" : "left"} isAnimationActive={false} dot={data.length < 35} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : <p className="py-2 text-xs text-slate-600 dark:text-slate-400">{fields.length ? t("analyzer_pick_series") : t("analyzer_waiting")}</p>}
    </section>
  );
}
