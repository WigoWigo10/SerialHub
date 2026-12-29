import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLanguage } from "../../hooks/useLanguage";
import { toHex } from "../../lib/formatters";
import { appendRetained } from "../../lib/bleFormat";
import { chunkText } from "../../lib/serialTraffic";
import { type TimelineBucket, chunkTimings } from "../../lib/bridgeTimeline";
import { BridgeTimeline } from "./BridgeTimeline";

interface SpyChunk {
  sequence: number;
  side: "A" | "B";
  received_at_ms: number;
  bytes: number[];
  /** Bytes aceitos pelo outro lado na Ponte/Interceptação; null na escuta. */
  forwarded?: number | null;
}

interface SpyBatch {
  chunks: SpyChunk[];
  overwritten: number;
  timeline?: TimelineBucket[];
}

type View = "hex" | "text";

/** Blocos mantidos na tela; os excedentes são contados em `dropped`. */
export const SPY_VISIBLE_LIMIT = 48;

const button = "shrink-0 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 dark:border-slate-700 dark:hover:bg-slate-800";

export function SpyTraffic({ id, running, visible, portA, portB }: { id: string; running: boolean; visible: boolean; portA: string; portB: string }) {
  const { t, language } = useLanguage();
  const cursor = useRef(0);
  const [overwritten, setOverwritten] = useState(0);
  const [failed, setFailed] = useState(false);
  const [rows, setRows] = useState<{ values: SpyChunk[]; dropped: number }>({ values: [], dropped: 0 });
  const [view, setView] = useState<View>("hex");
  const [frozen, setFrozen] = useState<{ values: SpyChunk[]; lastSequence: number }>();
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed">();
  const [timeline, setTimeline] = useState<{ buckets: TimelineBucket[]; endMs: number }>({ buckets: [], endMs: Date.now() });
  const [frozenTimeline, setFrozenTimeline] = useState<{ buckets: TimelineBucket[]; endMs: number }>();
  const [range, setRange] = useState<{ start: number; end: number }>();
  const clock = useMemo(() => new Intl.DateTimeFormat(language, {
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }), [language]);

  useEffect(() => {
    if (!visible) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const batch = await invoke<SpyBatch>("spy_traffic", { id, afterSequence: cursor.current });
        if (!current) return;
        setFailed(false);
        setOverwritten(batch.overwritten);
        const buckets = batch.timeline ?? [];
        // Parada: o minuto termina no último intervalo com tráfego.
        setTimeline({ buckets, endMs: running ? Date.now() : (buckets.at(-1)?.start_ms ?? Date.now()) + 99 });
        if (batch.chunks.length) {
          cursor.current = batch.chunks[batch.chunks.length - 1].sequence;
          setRows(previous => appendRetained(previous, batch.chunks, SPY_VISIBLE_LIMIT));
        }
      } catch {
        if (!current) return;
        setFailed(true);
      }
      if (running) timer = setTimeout(poll, 350);
    };
    void poll();
    return () => { current = false; clearTimeout(timer); };
  }, [id, running, visible]);

  useEffect(() => {
    if (!copyStatus) return;
    const timer = setTimeout(() => setCopyStatus(undefined), 2500);
    return () => clearTimeout(timer);
  }, [copyStatus]);

  const retained = frozen?.values ?? rows.values;
  const timings = useMemo(() => chunkTimings(retained), [retained]);
  const shown = range ? retained.filter(row => row.received_at_ms >= range.start && row.received_at_ms < range.end) : retained;
  const newWhileFrozen = frozen ? rows.values.filter(row => row.sequence > frozen.lastSequence).length : 0;
  const portName = (side: "A" | "B") => (side === "A" ? portA : portB) || t(side === "A" ? "bridge_port_a" : "bridge_port_b");
  const time = (ms: number) => `${clock.format(ms)}.${String(ms % 1000).padStart(3, "0")}`;

  // Só sinaliza quando o outro lado aceitou menos bytes que o bloco recebido.
  function partial(row: SpyChunk) {
    if (row.forwarded === null || row.forwarded === undefined || row.forwarded >= row.bytes.length) return undefined;
    return t("spy_chunk_partial").replace("{forwarded}", row.forwarded.toLocaleString(language)).replace("{total}", row.bytes.length.toLocaleString(language));
  }

  function render(bytes: number[]) {
    if (view === "hex") return { value: toHex(Uint8Array.from(bytes)), note: undefined };
    const decoded = chunkText(bytes);
    return {
      value: decoded.text,
      note: decoded.invalid ? t("spy_text_invalid") : decoded.incomplete ? t("spy_text_incomplete") : undefined,
    };
  }

  async function copy() {
    const lines = [...shown].reverse().map(row => {
      const { value, note } = render(row.bytes);
      const notes = [note, partial(row)].filter(Boolean).join("; ");
      return `${time(row.received_at_ms)}\t${portName(row.side)}\t${view === "hex" ? "HEX" : "TXT"}\t${value}${notes ? ` (${notes})` : ""}`;
    });
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  return (
    <section aria-labelledby="spy-traffic-title" className="flex h-[32rem] max-h-[80vh] min-h-40 min-w-0 resize-y flex-col gap-3 overflow-hidden rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <h2 id="spy-traffic-title" className="text-sm font-semibold">{t("spy_traffic_title")}</h2>
        <div role="group" aria-label={t("spy_traffic_controls")} className="flex flex-wrap items-center gap-2">
          {copyStatus && <span role="status" className="text-xs text-slate-600 dark:text-slate-400">{t(copyStatus === "copied" ? "spy_copied" : "spy_copy_failed")}</span>}
          <div role="group" aria-label={t("spy_view_label")} className="inline-flex overflow-hidden rounded-md border border-slate-300 text-xs dark:border-slate-700">
            {(["hex", "text"] as const).map(option => (
              <button key={option} type="button" aria-pressed={view === option} onClick={() => setView(option)}
                className={`px-2.5 py-1.5 font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 ${view === option ? "bg-violet-700 text-white" : "hover:bg-slate-100 dark:hover:bg-slate-800"}`}>
                {option === "hex" ? "HEX" : "TXT"}
              </button>
            ))}
          </div>
          <button type="button" className={button} aria-pressed={frozen !== undefined} disabled={!frozen && rows.values.length === 0}
            onClick={() => {
              setFrozenTimeline(frozen ? undefined : timeline);
              setFrozen(current => current ? undefined : { values: rows.values, lastSequence: rows.values.at(-1)?.sequence ?? cursor.current });
            }}>
            {t(frozen ? "spy_resume" : "spy_pause")}
          </button>
          <button type="button" className={button} disabled={shown.length === 0} onClick={() => void copy()}>{t("spy_copy")}</button>
          <button type="button" className={button} disabled={rows.values.length === 0 && rows.dropped === 0}
            onClick={() => { setFrozen(undefined); setFrozenTimeline(undefined); setRange(undefined); setRows({ values: [], dropped: 0 }); }}>{t("spy_clear")}</button>
        </div>
      </div>
      <p className="shrink-0 text-xs text-slate-600 dark:text-slate-400">{t("spy_chunk_hint")}</p>
      <BridgeTimeline {...(frozenTimeline ?? timeline)} portA={portName("A")} portB={portName("B")}
        range={range} onRange={setRange} oldestRetained={retained[0]?.received_at_ms} />
      {failed && <p role="alert" className="shrink-0 text-xs text-amber-800 dark:text-amber-300">{t("spy_traffic_failed")}</p>}
      {frozen && <p className="shrink-0 text-xs text-violet-700 dark:text-violet-300">{t("spy_frozen")} {newWhileFrozen.toLocaleString(language)}</p>}
      {(overwritten > 0 || rows.dropped > 0) && (
        <p className="shrink-0 text-xs text-amber-800 dark:text-amber-300">
          {[overwritten > 0 ? `${t("spy_traffic_overwritten")} ${overwritten.toLocaleString(language)}` : "",
            rows.dropped > 0 ? `${t("spy_traffic_dropped")} ${SPY_VISIBLE_LIMIT}: ${rows.dropped.toLocaleString(language)}` : ""].filter(Boolean).join(" · ")}
        </p>
      )}
      {shown.length === 0 ? (
        <p className="text-xs text-slate-600 dark:text-slate-400">{t(range ? "timeline_range_empty" : running ? "spy_waiting" : "spy_empty")}</p>
      ) : (
        <ol aria-labelledby="spy-traffic-title" tabIndex={0} className="min-h-0 flex-1 space-y-2 overflow-y-auto text-xs">
          {[...shown].reverse().map(row => {
            const { value, note } = render(row.bytes);
            return (
              <li key={row.sequence} className="rounded border border-slate-200 p-2 dark:border-slate-800">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className={`rounded px-1.5 py-0.5 font-semibold ${row.side === "A"
                    ? "bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300"
                    : "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300"}`}>{portName(row.side)}</span>
                  <time className="font-mono text-slate-600 dark:text-slate-400" dateTime={new Date(row.received_at_ms).toISOString()}>{time(row.received_at_ms)}</time>
                  <span className="text-slate-600 dark:text-slate-400">{row.bytes.length.toLocaleString(language)} B</span>
                  {timings.get(row.sequence)?.sinceLast !== undefined && (() => {
                    const timing = timings.get(row.sequence)!;
                    return timing.response
                      ? <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                          {t("timeline_response").replace("{side}", portName(row.side)).replace("{ms}", timing.sinceLast!.toLocaleString(language))}
                        </span>
                      : <span className="font-mono text-slate-500 dark:text-slate-400">+{timing.sinceLast!.toLocaleString(language)} ms</span>;
                  })()}
                </div>
                <p className="mt-1.5 whitespace-pre-wrap break-all font-mono">{value}</p>
                {note && <p className="mt-1 text-amber-800 dark:text-amber-300">{note}</p>}
                {partial(row) && <p role="note" className="mt-1 text-amber-800 dark:text-amber-300">{partial(row)}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
