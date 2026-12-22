import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Terminal } from "@xterm/xterm";
import type { SearchAddon } from "@xterm/addon-search";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useLanguage } from "../../hooks/useLanguage";
import { compileSearch, filterLines, logicalLines, type BufferRow, type FilterMode } from "../../lib/terminalSearch";

/** Linhas exibidas no filtro; as demais são contadas, não renderizadas. */
export const FILTER_VISIBLE_LIMIT = 2000;
const HIGHLIGHT_LIMIT = 1000;

const decorations = (dark: boolean) => dark
  ? { matchBackground: "#713f12", activeMatchBackground: "#ea580c", matchOverviewRuler: "#ca8a04", activeMatchColorOverviewRuler: "#f97316" }
  : { matchBackground: "#fde68a", activeMatchBackground: "#fb923c", matchOverviewRuler: "#ca8a04", activeMatchColorOverviewRuler: "#c2410c" };

function bufferRows(term: Terminal): BufferRow[] {
  const buffer = term.buffer.active;
  const rows: BufferRow[] = [];
  // Rows below the cursor are only the empty viewport, not received output.
  const last = Math.min(buffer.length - 1, buffer.baseY + buffer.cursorY);
  for (let index = 0; index <= last; index++) {
    const line = buffer.getLine(index);
    if (line) rows.push({ text: line.translateToString(true), wrapped: line.isWrapped });
  }
  return rows;
}

const control = "rounded px-1.5 py-1 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500";
const toggle = (on: boolean) => `${control} border ${on
  ? "border-blue-600 bg-blue-600 text-white dark:border-blue-500 dark:bg-blue-600"
  : "border-slate-300 text-slate-700 hover:bg-slate-200 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"}`;

export function TerminalSearch({ term, addon, hex, dark, dataVersion, filterHost, onClose }: {
  term: Terminal | null;
  addon: SearchAddon | null;
  hex: boolean;
  dark: boolean;
  /** Muda quando novos dados são escritos no terminal. */
  dataVersion: number;
  /** Área sobre o terminal onde a lista filtrada é exibida. */
  filterHost: (content: ReactNode) => ReactNode;
  onClose: () => void;
}) {
  const { t, language } = useLanguage();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [regex, setRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [filter, setFilter] = useState<FilterMode | null>(null);
  const [results, setResults] = useState<{ index: number; count: number } | null>(null);
  const [searchedVersion, setSearchedVersion] = useState(dataVersion);
  const compiled = useMemo(() => compileSearch({ text, regex, caseSensitive, hex }), [text, regex, caseSensitive, hex]);
  const valid = compiled?.ok ? compiled : null;

  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  useEffect(() => {
    if (!addon) return;
    const subscription = addon.onDidChangeResults(({ resultIndex, resultCount }) => setResults({ index: resultIndex, count: resultCount }));
    return () => subscription.dispose();
  }, [addon]);

  const options = (incremental: boolean) => valid && {
    regex: true, caseSensitive: valid.caseSensitive, incremental, decorations: decorations(dark),
  };
  function find(direction: "next" | "previous", incremental = false) {
    const searchOptions = options(incremental);
    if (!addon || !valid || !searchOptions) return;
    if (direction === "next") addon.findNext(valid.source, searchOptions);
    else addon.findPrevious(valid.source, searchOptions);
    setSearchedVersion(dataVersion);
  }

  // Nova consulta: destaca a partir da posição atual sem esperar o Enter.
  useEffect(() => {
    if (!addon) return;
    if (!valid) { addon.clearDecorations(); setResults(null); return; }
    find("next", true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addon, valid?.source, valid?.caseSensitive, dark]);
  useEffect(() => () => addon?.clearDecorations(), [addon]);

  // O filtro relê o buffer quando chegam dados; a linha em andamento é reavaliada.
  const filtered = useMemo(() => {
    if (!filter || !valid || !term) return null;
    return filterLines(logicalLines(bufferRows(term)), valid, filter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, valid, term, dataVersion]);

  const stale = valid !== null && dataVersion !== searchedVersion && !filter;
  const error = compiled && !compiled.ok ? t(`terminal_search_${compiled.error}`) : null;
  const count = results === null || !valid ? null
    : results.count === 0 ? t("terminal_search_none")
    : results.index < 0 ? t("terminal_search_many").replace("{limit}", HIGHLIGHT_LIMIT.toLocaleString(language))
    : t("terminal_search_position").replace("{index}", (results.index + 1).toLocaleString(language))
      .replace("{count}", results.count.toLocaleString(language));
  const shown = filtered ? filtered.lines.slice(-FILTER_VISIBLE_LIMIT) : [];

  return (
    <>
      <div role="search" aria-label={t("terminal_search")} className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-900"
        onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }}>
        <input ref={input} value={text} onChange={event => setText(event.target.value)} spellCheck={false}
          aria-label={t("terminal_search")} aria-invalid={error ? true : undefined} aria-describedby="terminal-search-status"
          placeholder={t(hex && !regex ? "terminal_search_placeholder_hex" : "terminal_search_placeholder")}
          onKeyDown={event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            find(event.shiftKey ? "previous" : "next");
          }}
          className="min-w-0 flex-1 basis-40 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/30 aria-[invalid=true]:border-red-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
        <button type="button" aria-pressed={caseSensitive} title={t("terminal_search_case")} aria-label={t("terminal_search_case")}
          onClick={() => setCaseSensitive(value => !value)} disabled={hex && !regex} className={toggle(caseSensitive && !(hex && !regex))}>Aa</button>
        <button type="button" aria-pressed={regex} title={t("terminal_search_regex")} aria-label={t("terminal_search_regex")}
          onClick={() => setRegex(value => !value)} className={toggle(regex)}>.*</button>
        <button type="button" aria-label={t("terminal_search_previous")} title={`${t("terminal_search_previous")} (Shift+Enter)`} disabled={!valid || Boolean(filter)}
          onClick={() => find("previous")} className={`${control} text-slate-700 hover:bg-slate-200 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800`}><ChevronUp size={14} aria-hidden="true" /></button>
        <button type="button" aria-label={t("terminal_search_next")} title={`${t("terminal_search_next")} (Enter)`} disabled={!valid || Boolean(filter)}
          onClick={() => find("next")} className={`${control} text-slate-700 hover:bg-slate-200 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800`}><ChevronDown size={14} aria-hidden="true" /></button>
        <div role="group" aria-label={t("terminal_filter")} className="flex items-center gap-1">
          <button type="button" aria-pressed={filter === "include"} disabled={!valid} onClick={() => setFilter(value => value === "include" ? null : "include")}
            className={`${toggle(filter === "include")} disabled:opacity-40`}>{t("terminal_filter_include")}</button>
          <button type="button" aria-pressed={filter === "exclude"} disabled={!valid} onClick={() => setFilter(value => value === "exclude" ? null : "exclude")}
            className={`${toggle(filter === "exclude")} disabled:opacity-40`}>{t("terminal_filter_exclude")}</button>
        </div>
        <span id="terminal-search-status" role="status" className={`min-w-0 text-xs ${error ? "text-red-700 dark:text-red-300" : "text-slate-600 dark:text-slate-400"}`}>
          {error ?? (filtered
            ? t("terminal_filter_count").replace("{shown}", filtered.lines.length.toLocaleString(language)).replace("{total}", filtered.total.toLocaleString(language))
            : count)}
          {stale && <> · {t("terminal_search_stale")}</>}
        </span>
        <button type="button" aria-label={t("terminal_search_close")} title={`${t("terminal_search_close")} (Esc)`} onClick={onClose}
          className={`${control} ml-auto text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800`}><X size={14} aria-hidden="true" /></button>
      </div>
      {filtered && filterHost(
        <section aria-label={t("terminal_filter_view")} className="absolute inset-0 z-20 flex flex-col bg-white dark:bg-slate-950">
          {filtered.lines.length > FILTER_VISIBLE_LIMIT && (
            <p className="shrink-0 border-b border-slate-200 px-3 py-1 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
              {t("terminal_filter_limit").replace("{limit}", FILTER_VISIBLE_LIMIT.toLocaleString(language))}
            </p>
          )}
          {shown.length === 0
            ? <p className="p-3 text-xs text-slate-600 dark:text-slate-400">{t("terminal_filter_empty")}</p>
            : <ol tabIndex={0} aria-label={t("terminal_filter_view")} className="min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-xs leading-5 text-slate-900 dark:text-slate-100">
                {shown.map(line => <li key={line.row} className="whitespace-pre-wrap break-all">{line.text || " "}</li>)}
              </ol>}
        </section>
      )}
    </>
  );
}
