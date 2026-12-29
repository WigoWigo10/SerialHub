import { useMemo, useState } from "react";
import { useLanguage } from "../../hooks/useLanguage";
import { type TimelineBucket, type TimelineBar, nearestActiveBar, timelineBars } from "../../lib/bridgeTimeline";

const WIDTH = 600;
const LANE = 28;
const GAP = 6;

interface Props {
  buckets: TimelineBucket[];
  endMs: number;
  portA: string;
  portB: string;
  range?: { start: number; end: number };
  onRange: (range?: { start: number; end: number }) => void;
  /** Horário do bloco mais antigo ainda na lista, para avisar quando o intervalo já saiu dela. */
  oldestRetained?: number;
}

/** Duas faixas (A → B em cima, B → A embaixo) com os bytes de cada intervalo do último minuto. */
export function BridgeTimeline({ buckets, endMs, portA, portB, range, onRange, oldestRetained }: Props) {
  const { t, language } = useLanguage();
  const [groupMs, setGroupMs] = useState<100 | 1000>(100);
  // Início do intervalo sob o ponteiro (não o índice: a faixa anda a cada consulta).
  const [hoveredStart, setHoveredStart] = useState<number>();
  const bars = useMemo(() => timelineBars(buckets, endMs, groupMs), [buckets, endMs, groupMs]);
  const peak = Math.max(1, ...bars.map(bar => Math.max(bar.bytes[0], bar.bytes[1])));
  const width = WIDTH / bars.length;
  const totals = bars.reduce((sum, bar) => [sum[0] + bar.bytes[0], sum[1] + bar.bytes[1]], [0, 0]);
  const clock = useMemo(() => new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }), [language]);
  const time = (ms: number) => `${clock.format(ms)}.${String(ms % 1000).padStart(3, "0")}`;

  function describe(bar: TimelineBar) {
    const parts = [
      `${time(bar.start)}–${time(bar.end)}`,
      `${portA} → ${portB}: ${bar.bytes[0].toLocaleString(language)} B / ${bar.chunks[0]}`,
      `${portB} → ${portA}: ${bar.bytes[1].toLocaleString(language)} B / ${bar.chunks[1]}`,
    ];
    if (bar.partial) parts.push(`${t("timeline_partial")}: ${bar.partial}`);
    if (bar.stalled) parts.push(`${t("timeline_stalled")}: ${bar.stalled}`);
    if (bar.fault) parts.push(t("timeline_fault"));
    return parts.join(" · ");
  }

  /** Barra com tráfego sob o ponteiro, com tolerância de ~8 px. */
  function barAt(event: React.MouseEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width) return undefined;
    const perBar = box.width / bars.length;
    const index = Math.min(bars.length - 1, Math.max(0, Math.floor((event.clientX - box.left) / perBar)));
    return nearestActiveBar(bars, index, Math.max(1, Math.ceil(8 / perBar)));
  }

  const hovered = hoveredStart === undefined ? undefined : bars.find(bar => bar.start === hoveredStart && (bar.chunks[0] || bar.chunks[1] || bar.fault));
  const selected = range && bars.find(bar => bar.start === range.start && bar.end === range.end);
  const outOfList = range && oldestRetained !== undefined && range.end <= oldestRetained;

  return (
    <div className="shrink-0 space-y-1 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{t("timeline_title")}</span>
        <div role="group" aria-label={t("timeline_resolution")} className="inline-flex overflow-hidden rounded-md border border-slate-300 dark:border-slate-700">
          {([100, 1000] as const).map(option => (
            <button key={option} type="button" aria-pressed={groupMs === option}
              onClick={() => { setGroupMs(option); onRange(undefined); }}
              className={`px-2 py-1 ${groupMs === option ? "bg-violet-700 text-white" : "hover:bg-slate-100 dark:hover:bg-slate-800"}`}>
              {option === 100 ? "100 ms" : "1 s"}
            </button>
          ))}
        </div>
        <span className="text-slate-600 dark:text-slate-400">
          {t("timeline_last_minute")}: {portA} → {portB} {totals[0].toLocaleString(language)} B · {portB} → {portA} {totals[1].toLocaleString(language)} B
        </span>
        {range && (
          <button type="button" className="rounded border border-slate-300 px-2 py-0.5 dark:border-slate-700" onClick={() => onRange(undefined)}>
            {t("timeline_clear_range")}
          </button>
        )}
      </div>
      <svg viewBox={`0 0 ${WIDTH} ${LANE * 2 + GAP}`} preserveAspectRatio="none"
        className={`h-16 w-full rounded border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950 ${hovered ? "cursor-pointer" : ""}`}
        role="group" aria-label={`${t("timeline_title")} · ${t("timeline_last_minute")}`}
        onMouseMove={event => { const index = barAt(event); setHoveredStart(index === undefined ? undefined : bars[index].start); }}
        onMouseLeave={() => setHoveredStart(undefined)}
        onClick={event => {
          // O intervalo descrito abaixo da faixa tem prioridade: a faixa pode ter andado desde então.
          const index = barAt(event);
          const bar = hovered ?? (index === undefined ? undefined : bars[index]);
          if (!bar) return;
          onRange(selected?.start === bar.start ? undefined : { start: bar.start, end: bar.end });
        }}>
        {bars.map((bar, index) => {
          const x = index * width;
          const active = !!selected && selected.start === bar.start;
          const empty = !bar.chunks[0] && !bar.chunks[1] && !bar.fault;
          // Mínimo visível para intervalos com poucos bytes ao lado de um pico.
          const height = (bytes: number) => bytes ? Math.max(3, (bytes / peak) * LANE) : 0;
          const heightA = height(bar.bytes[0]);
          const heightB = height(bar.bytes[1]);
          const drawn = Math.max(width - 0.5, 2.5);
          return (
            <g key={bar.start}>
              {!empty && <title>{describe(bar)}</title>}
              {(active || hovered?.start === bar.start) && (
                <rect x={x - 1} y={0} width={drawn + 2} height={LANE * 2 + GAP}
                  strokeWidth={active ? 1.5 : 0} vectorEffect="non-scaling-stroke"
                  className={active ? "fill-violet-200 stroke-violet-700 dark:fill-violet-900 dark:stroke-violet-300" : "fill-slate-200 dark:fill-slate-800"} />
              )}
              {/* Cores por classe: seguem o tema e o alto contraste (>= 3:1 contra o fundo). */}
              {heightA > 0 && <rect x={x} y={LANE - heightA} width={drawn} height={heightA} className="fill-cyan-700 dark:fill-cyan-400" />}
              {heightB > 0 && <rect x={x} y={LANE + GAP} width={drawn} height={heightB} className="fill-violet-700 dark:fill-violet-400" />}
              {(bar.partial > 0 || bar.stalled > 0) && <rect x={x} y={LANE} width={drawn} height={GAP} className="fill-amber-700 dark:fill-amber-400" />}
              {bar.fault && <>
                <rect x={x} y={0} width={Math.max(drawn, 3)} height={4} className="fill-red-600 dark:fill-red-400" />
                <rect x={x} y={LANE * 2 + GAP - 4} width={Math.max(drawn, 3)} height={4} className="fill-red-600 dark:fill-red-400" />
              </>}
            </g>
          );
        })}
      </svg>
      <p className="min-h-4 font-mono text-slate-700 dark:text-slate-300" aria-live="off">
        {hovered ? describe(hovered) : "\u00a0"}
      </p>
      <p className="text-slate-600 dark:text-slate-400">{t("timeline_hint")}</p>
      {range && <p role="status" className="text-violet-700 dark:text-violet-300">
        {t("timeline_range")} {time(range.start)}–{time(range.end)}{outOfList ? ` · ${t("timeline_range_overwritten")}` : ""}
      </p>}
    </div>
  );
}
