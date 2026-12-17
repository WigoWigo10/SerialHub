import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronDown, Pencil, Plus, Square } from "lucide-react";
import toast from "react-hot-toast";
import { useSettingsStore } from "../../stores/settingsStore";
import { useLanguage } from "../../hooks/useLanguage";
import { ModalDialog } from "../ui/ModalDialog";
import { flattenPastedJson, sendAction, sendSerialBytes, sendSerialText, type LineEnding } from "../../lib/serialActions";
import {
  MACRO_LIMIT, MACRO_NAME_MAX, REPEAT_COUNT_MAX, REPEAT_INTERVAL_MAX_MS, REPEAT_INTERVAL_MIN_MS,
  macroByteCount, runMacro, sanitizeMacros, validateMacro, type MacroPayload, type SerialMacro,
} from "../../lib/serialMacros";

type Running = { id: string; sent: number; total: number };

function newMacro(): SerialMacro {
  return { id: crypto.randomUUID(), name: "", format: "TXT", content: "", lineEnding: "CRLF", repeat: null };
}

/** Envia pelo mesmo caminho do botão Enviar: sessão esperada e bytes aceitos conferidos. */
async function sendPayload(payload: MacroPayload) {
  const done = await sendAction(async () => {
    const expectedSessionId = useSettingsStore.getState().serialSessionId;
    if (payload.kind === "bytes") {
      await sendSerialBytes(payload.bytes, content => invoke<number>("write_serial_bytes", { content, expectedSessionId }));
    } else {
      await sendSerialText(payload.content, content => invoke<number>("write_serial", { content, expectedSessionId }));
    }
    return true;
  }, value => useSettingsStore.setState({ sendOperationPending: value }));
  if (!done) throw new Error("outro envio em andamento");
}

export function MacroBar() {
  const { t } = useLanguage();
  const storedMacros = useSettingsStore(state => state.macros);
  const setMacros = useSettingsStore(state => state.setMacros);
  const open = useSettingsStore(state => state.macrosOpen);
  const setOpen = useSettingsStore(state => state.setMacrosOpen);
  const connected = useSettingsStore(state => state.connected);
  const sessionId = useSettingsStore(state => state.serialSessionId);
  const serialOperationPending = useSettingsStore(state => state.serialOperationPending);
  const sendOperationPending = useSettingsStore(state => state.sendOperationPending);
  const activityMode = useSettingsStore(state => state.activityMode);
  const macros = useMemo(() => sanitizeMacros(storedMacros), [storedMacros]);
  // Entradas persistidas descartadas na leitura são informadas, nunca silenciosas.
  const ignored = Array.isArray(storedMacros) ? storedMacros.length - macros.length : 0;

  const [editing, setEditing] = useState<SerialMacro | null>(null);
  const [running, setRunning] = useState<Running | null>(null);
  const cancelRef = useRef<{ cancelled: boolean } | null>(null);
  const timerRef = useRef<{ id?: number; resolve?: () => void }>({});

  const stop = () => {
    if (cancelRef.current) cancelRef.current.cancelled = true;
    window.clearTimeout(timerRef.current.id);
    timerRef.current.resolve?.();
  };
  // Repetição nunca sobrevive a desconexão ou troca de sessão.
  useEffect(() => stop, [sessionId, connected]);

  const canSend = connected && !serialOperationPending;

  const trigger = async (macro: SerialMacro) => {
    if (cancelRef.current && !cancelRef.current.cancelled) return;
    if (!useSettingsStore.getState().connected) { toast.error(t("serial_not_connected")); return; }
    const token = { cancelled: false };
    cancelRef.current = token;
    const total = macro.repeat?.count ?? 1;
    setRunning({ id: macro.id, sent: 0, total });
    let sent = 0;
    try {
      sent = await runMacro(macro, {
        send: sendPayload,
        cancelled: () => token.cancelled,
        wait: ms => new Promise(resolve => {
          timerRef.current = { resolve: () => resolve(), id: window.setTimeout(resolve, ms) };
        }),
        progress: (count) => { sent = count; setRunning({ id: macro.id, sent: count, total }); },
      });
    } catch (error) {
      toast.error(`${t("macro_run_error").replace("{name}", macro.name).replace("{sent}", String(sent)).replace("{total}", String(total))} ${error}`, { duration: 8000 });
    } finally {
      if (cancelRef.current === token) cancelRef.current = null;
      setRunning(null);
    }
  };

  // Alt+1..9 dispara a macro correspondente, só com o Monitor Serial visível.
  const triggerRef = useRef(trigger);
  triggerRef.current = trigger;
  useEffect(() => {
    if (activityMode !== "SERIAL") return;
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || !/^Digit[1-9]$/.test(event.code)) return;
      if (document.querySelector('[role="dialog"]')) return;
      const macro = macros[Number(event.code.slice(5)) - 1];
      if (!macro) return;
      event.preventDefault();
      if (canSend && !useSettingsStore.getState().sendOperationPending) void triggerRef.current(macro);
    };
    // Captura: o terminal (xterm) consome teclas com foco nele antes da fase de bolha.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [activityMode, macros, canSend]);

  const save = (macro: SerialMacro) => {
    const index = macros.findIndex(item => item.id === macro.id);
    const clean = { ...macro, name: macro.name.trim() };
    setMacros(index === -1 ? [...macros, clean] : macros.map(item => item.id === macro.id ? clean : item));
    setEditing(null);
  };
  const remove = (id: string) => { setMacros(macros.filter(item => item.id !== id)); setEditing(null); };

  return (
    <div className="shrink-0 border-t border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900/60">
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-1">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="serial-macro-list"
          className="flex items-center gap-1 rounded px-1 py-0.5 text-xs font-bold uppercase tracking-wide text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200">
          <ChevronDown size={14} className={`transition-transform ${open ? "" : "-rotate-90"}`} aria-hidden="true" />
          {t("macros_title")}
          {!open && macros.length > 0 && <span className="ml-1 rounded-full bg-slate-200 px-1.5 text-xs dark:bg-slate-700">{macros.length}</span>}
        </button>
        {!open && running && (
          <button type="button" onClick={stop} className="flex items-center gap-1 rounded border border-amber-500 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">
            <Square size={10} aria-hidden="true" /> {t("macro_stop")} {running.sent}/{running.total}
          </button>
        )}
        {open && (
          <div id="serial-macro-list" className="flex flex-wrap items-center gap-1.5">
            {ignored > 0 && (
              <span role="status" className="text-xs text-amber-700 dark:text-amber-300" title={t("macro_ignored_hint")}>
                {t("macro_ignored").replace("{n}", String(ignored))}
              </span>
            )}
            {macros.length === 0 && <span className="text-xs text-slate-500 dark:text-slate-400">{t("macro_empty")}</span>}
            {macros.map((macro, index) => {
              const isRunning = running?.id === macro.id;
              return (
                <div key={macro.id} className={`flex items-center rounded-md border text-xs ${isRunning ? "border-amber-500 bg-amber-500/10" : "border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-950"}`}>
                  <button type="button" disabled={!isRunning && (!canSend || sendOperationPending || Boolean(running))}
                    onClick={() => isRunning ? stop() : void trigger(macro)}
                    title={`${macro.content}${macro.repeat ? ` · ${macro.repeat.count}× / ${macro.repeat.intervalMs} ms` : ""}`}
                    aria-label={isRunning ? `${t("macro_stop")} ${macro.name}` : `${macro.name} (Alt+${index + 1})`}
                    className="flex items-center gap-1.5 rounded-l-md px-2 py-1 text-slate-800 enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-200 dark:enabled:hover:bg-slate-800">
                    <span className={`rounded px-1 font-mono font-bold ${macro.format === "HEX" ? "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300" : "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300"}`}>{macro.format}</span>
                    <span className="max-w-[10rem] truncate">{macro.name}</span>
                    {isRunning
                      ? <span className="flex items-center gap-1 text-amber-700 dark:text-amber-300"><Square size={10} aria-hidden="true" />{running!.sent}/{running!.total}</span>
                      : <span className="rounded border border-slate-300 px-1 font-mono text-slate-500 dark:border-slate-600 dark:text-slate-400">Alt+{index + 1}</span>}
                  </button>
                  <button type="button" onClick={() => setEditing(macro)} disabled={isRunning}
                    aria-label={`${t("macro_edit_title")}: ${macro.name}`}
                    className="border-l border-slate-300 px-1.5 py-1 text-slate-500 hover:text-slate-800 disabled:opacity-40 dark:border-slate-700 dark:hover:text-slate-200">
                    <Pencil size={12} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
            <button type="button" onClick={() => setEditing(newMacro())} disabled={macros.length >= MACRO_LIMIT}
              title={macros.length >= MACRO_LIMIT ? t("macro_limit_reached") : undefined}
              className="flex items-center gap-1 rounded-md border border-dashed border-slate-400 px-2 py-1 text-xs text-slate-600 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:text-slate-400 dark:hover:text-slate-200">
              <Plus size={12} aria-hidden="true" /> {t("macro_new")}
            </button>
          </div>
        )}
      </div>
      {editing && (
        <MacroEditor macro={editing} isNew={!macros.some(item => item.id === editing.id)}
          onCancel={() => setEditing(null)} onSave={save} onDelete={remove} />
      )}
    </div>
  );
}

function MacroEditor({ macro, isNew, onCancel, onSave, onDelete }: {
  macro: SerialMacro; isNew: boolean;
  onCancel: () => void; onSave: (macro: SerialMacro) => void; onDelete: (id: string) => void;
}) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState(macro);
  const [repeatOn, setRepeatOn] = useState(Boolean(macro.repeat));
  const [interval, setIntervalText] = useState(String(macro.repeat?.intervalMs ?? 500));
  const [count, setCount] = useState(String(macro.repeat?.count ?? 10));
  const candidate: SerialMacro = { ...draft, repeat: repeatOn ? { intervalMs: Number(interval), count: Number(count) } : null };
  const error = validateMacro(candidate);
  const bytes = macroByteCount(candidate);
  const showError = error && !(error === "name" && !draft.name) && !(error === "content" && !draft.content);
  const field = "w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200";
  const label = "mb-1 block text-xs font-bold text-slate-600 dark:text-slate-400";

  return (
    <ModalDialog labelledBy="macro-editor-title" onClose={onCancel} panelClassName="max-w-md">
      <form onSubmit={event => { event.preventDefault(); if (!error) onSave(candidate); }} className="space-y-3">
        <h2 id="macro-editor-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">{t(isNew ? "macro_new_title" : "macro_edit_title")}</h2>
        <div>
          <label htmlFor="macro-name" className={label}>{t("macro_name")}</label>
          <input id="macro-name" className={field} maxLength={MACRO_NAME_MAX} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
        </div>
        <div className="flex gap-3">
          <div className="flex-1">
            <span id="macro-format" className={label}>{t("macro_format")}</span>
            <div role="group" aria-labelledby="macro-format" className="flex overflow-hidden rounded-md border border-slate-300 dark:border-slate-700">
              {(["TXT", "HEX"] as const).map(format => (
                <button key={format} type="button" aria-pressed={draft.format === format} onClick={() => setDraft({ ...draft, format })}
                  className={`flex-1 py-1.5 font-mono text-xs font-bold ${draft.format === format ? "bg-slate-200 text-slate-900 dark:bg-slate-700 dark:text-white" : "text-slate-600 dark:text-slate-400"}`}>{format}</button>
              ))}
            </div>
          </div>
          <div className="flex-1">
            <label htmlFor="macro-ending" className={label}>{t("line_ending_tooltip")}</label>
            <select id="macro-ending" className={field} value={draft.lineEnding} onChange={e => setDraft({ ...draft, lineEnding: e.target.value as LineEnding })}>
              <option value="NONE">{t("line_ending_none")}</option>
              <option value="LF">LF (\n)</option>
              <option value="CRLF">CRLF (\r\n)</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="macro-content" className={label}>{t("macro_content")}</label>
          <input id="macro-content" className={`${field} font-mono`} spellCheck={false} value={draft.content}
            placeholder={t(draft.format === "HEX" ? "input_placeholder_hex" : "input_placeholder_ascii")}
            aria-invalid={error === "hex"} aria-describedby="macro-status"
            onPaste={e => {
              // Mesmo ajuste da barra de comandos: só quebras e indentação, sem reinterpretar o JSON.
              if (draft.format !== "TXT") return;
              const flattened = flattenPastedJson(e.clipboardData.getData("text"));
              if (flattened === null) return;
              e.preventDefault();
              const start = e.currentTarget.selectionStart ?? draft.content.length;
              const end = e.currentTarget.selectionEnd ?? draft.content.length;
              setDraft({ ...draft, content: draft.content.slice(0, start) + flattened + draft.content.slice(end) });
            }}
            onChange={e => setDraft({ ...draft, content: e.target.value })} />
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <input type="checkbox" checked={repeatOn} onChange={e => setRepeatOn(e.target.checked)} />
          {t("macro_repeat")}
        </label>
        {repeatOn && (
          <div className="flex gap-3">
            <div className="flex-1">
              <label htmlFor="macro-interval" className={label}>{t("macro_interval")}</label>
              <input id="macro-interval" type="number" min={REPEAT_INTERVAL_MIN_MS} max={REPEAT_INTERVAL_MAX_MS} step={1} className={`${field} font-mono`} value={interval} onChange={e => setIntervalText(e.target.value)} />
            </div>
            <div className="flex-1">
              <label htmlFor="macro-count" className={label}>{t("macro_count")}</label>
              <input id="macro-count" type="number" min={1} max={REPEAT_COUNT_MAX} step={1} className={`${field} font-mono`} value={count} onChange={e => setCount(e.target.value)} />
            </div>
          </div>
        )}
        <p id="macro-status" aria-live="polite" className={`min-h-[1rem] text-xs ${showError ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}>
          {showError ? t(`macro_error_${error}` as "macro_error_name")
            : bytes !== null ? `✓ ${t("send_bytes_count").replace("{n}", String(bytes))}` : ""}
        </p>
        <div className="flex justify-between gap-2">
          {!isNew ? <button type="button" onClick={() => onDelete(macro.id)} className="rounded-md px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10">{t("macro_delete")}</button> : <span />}
          <div className="flex gap-2">
            <button type="button" onClick={onCancel} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">{t("settings_cancel")}</button>
            <button type="submit" disabled={Boolean(error)} className="rounded-md bg-blue-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400 dark:disabled:bg-slate-700">{t("macro_save")}</button>
          </div>
        </div>
      </form>
    </ModalDialog>
  );
}
