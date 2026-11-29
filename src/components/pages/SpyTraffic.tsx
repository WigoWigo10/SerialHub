import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLanguage } from "../../hooks/useLanguage";
import { toHex } from "../../lib/formatters";

interface SpyChunk {
  sequence: number;
  side: "A" | "B";
  received_at_ms: number;
  bytes: number[];
}

interface SpyBatch {
  chunks: SpyChunk[];
  overwritten: number;
}

const VISIBLE_LIMIT = 48;

export function SpyTraffic({ id, running, visible }: { id: string; running: boolean; visible: boolean }) {
  const { t, language } = useLanguage();
  const cursor = useRef(0);
  const [overwritten, setOverwritten] = useState(0);
  const [failed, setFailed] = useState(false);
  const [rows, setRows] = useState<Array<Omit<SpyChunk, "bytes"> & { hex: string }>>([]);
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
        if (batch.chunks.length) {
          cursor.current = batch.chunks[batch.chunks.length - 1].sequence;
          const latest = batch.chunks.slice(-VISIBLE_LIMIT).map(({ bytes, ...row }) => ({
            ...row, hex: toHex(Uint8Array.from(bytes)),
          }));
          setRows(previous => [...previous, ...latest].slice(-VISIBLE_LIMIT));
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

  return (
    <section aria-labelledby="spy-traffic-title" className="min-w-0 space-y-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <h2 id="spy-traffic-title" className="text-sm font-semibold">{t("spy_traffic_title")}</h2>
      {failed && <p role="alert" className="text-xs text-amber-800 dark:text-amber-300">{t("spy_traffic_failed")}</p>}
      {overwritten > 0 && <p className="text-xs text-amber-800 dark:text-amber-300">{t("spy_traffic_overwritten")} {overwritten.toLocaleString(language)}</p>}
      {rows.length === 0 ? (
        <p className="text-xs text-slate-600 dark:text-slate-400">{t(running ? "spy_waiting" : "spy_empty")}</p>
      ) : (
        <ol aria-labelledby="spy-traffic-title" tabIndex={0} className="max-h-80 space-y-2 overflow-y-auto text-xs">
          {[...rows].reverse().map(row => (
            <li key={row.sequence} className="rounded border border-slate-200 p-2 dark:border-slate-800">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className={`rounded px-1.5 py-0.5 font-semibold ${row.side === "A"
                  ? "bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300"
                  : "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300"}`}>{t(row.side === "A" ? "bridge_port_a" : "bridge_port_b")}</span>
                <time className="font-mono text-slate-600 dark:text-slate-400" dateTime={new Date(row.received_at_ms).toISOString()}>
                  {clock.format(row.received_at_ms)}.{String(row.received_at_ms % 1000).padStart(3, "0")}
                </time>
              </div>
              <p className="mt-1.5 break-all font-mono">{row.hex}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
