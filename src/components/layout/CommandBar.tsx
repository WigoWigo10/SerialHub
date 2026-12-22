import { useShallow } from "zustand/react/shallow";
import { useState, useEffect, useRef, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Send,
  CornerDownLeft,
  ChevronDown,
  Eraser,
  Repeat2,
} from "lucide-react";
import { useSettingsStore } from "../../stores/settingsStore";
import { LedIndicator } from "../ui/LedIndicator";
import { useLanguage } from "../../hooks/useLanguage";
import { Tooltip } from "../ui/Tooltip";
import toast from "react-hot-toast";
import {
  sendAction, prepareSerialText, sendSerialText, sendSerialBytes, parseHexBytes,
  lineEndingBytes, flattenPastedJson, type LineEnding,
} from "../../lib/serialActions";
import { listenSafely } from "../../lib/serialPresentation";
import { checksumBytes, formatHex, readChecksumChoice, withChecksum } from "../../lib/checksum";
import { ChecksumPicker } from "../ui/ChecksumPicker";

export function CommandBar() {
  const [text, setText] = useState("");
  const connected = useSettingsStore(state => state.connected);
  const serialOperationPending = useSettingsStore(state => state.serialOperationPending);
  const sendOperationPending = useSettingsStore(state => state.sendOperationPending);
  const sessionId = useSettingsStore(state => state.serialSessionId);
  const pinPending = useRef(new Set<string>());

  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [draft, setDraft] = useState("");

  const { localEcho, toggleLocalEcho, lineEnding, setLineEnding, sendFormat, setSendFormat } = useSettingsStore(
    useShallow((state) => ({
      localEcho: state.localEcho,
      toggleLocalEcho: state.toggleLocalEcho,
      lineEnding: state.lineEnding,
      setLineEnding: state.setLineEnding,
      sendFormat: state.sendFormat,
      setSendFormat: state.setSendFormat,
    })),
  );
  const storedChecksum = useSettingsStore(state => state.sendChecksum);
  const setSendChecksum = useSettingsStore(state => state.setSendChecksum);
  // Escolha salva é dado externo: inválida vale como nenhuma.
  const checksum = readChecksumChoice(storedChecksum) ?? null;
  const { t } = useLanguage();

  const [rxActive, setRxActive] = useState(false);
  const [txActive, setTxActive] = useState(false);
  const [dtrState, setDtrState] = useState(false);
  const [rtsState, setRtsState] = useState(false);

  const rxTimeout = useRef<number>();
  const txTimeout = useRef<number>();
  const inputRef = useRef<HTMLInputElement>(null);

  const isHex = sendFormat === "HEX";
  const hex = useMemo(() => (isHex && text.trim() ? parseHexBytes(text) : null), [isHex, text]);
  const hexError = hex && !hex.ok
    ? (hex.error === "invalid" ? t("hex_error_invalid").replace("{token}", hex.token ?? "")
      : hex.error === "odd" ? t("hex_error_odd") : t("hex_error_empty"))
    : null;
  const checksumPreview = hex?.ok && checksum ? formatHex(checksumBytes(checksum, hex.bytes)) : null;
  const hexCount = hex?.ok ? withChecksum(hex.bytes, checksum).length + lineEndingBytes(lineEnding).length : null;

  // Só remove quebras de linha e indentação; não faz JSON.parse/stringify
  // (que alteraria números grandes, "1.0" e chaves repetidas).
  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (isHex) return;
    const flattened = flattenPastedJson(e.clipboardData.getData("text"));
    if (flattened === null) return;
    e.preventDefault();
    const input = e.currentTarget;
    const start = input.selectionStart ?? text.length;
    const end = input.selectionEnd ?? text.length;
    setText(text.substring(0, start) + flattened + text.substring(end));
    toast.success(t("json_minified"));
    setTimeout(() => {
      if (inputRef.current) inputRef.current.selectionStart = inputRef.current.selectionEnd = start + flattened.length;
    }, 0);
  };

  useEffect(() => {
    const unlistenRx = listenSafely(receive => listen("serial-data", receive), () => {
      setRxActive(true); clearTimeout(rxTimeout.current);
      rxTimeout.current = window.setTimeout(() => setRxActive(false), 50);
    });
    const unlistenTx = listenSafely(receive => listen("serial-sent", receive), () => {
      setTxActive(true); clearTimeout(txTimeout.current);
      txTimeout.current = window.setTimeout(() => setTxActive(false), 50);
    });
    return () => { unlistenRx(); unlistenTx(); clearTimeout(rxTimeout.current); clearTimeout(txTimeout.current); };
  }, []);

  useEffect(() => { setDtrState(false); setRtsState(false); }, [sessionId, connected]);
  const togglePin = async (pin: "DTR" | "RTS", currentState: boolean, setter: (v: boolean) => void) => {
    const state = useSettingsStore.getState();
    if (!state.connected || state.serialOperationPending || pinPending.current.has(pin)) return;
    pinPending.current.add(pin);
    const expectedSessionId = state.serialSessionId;
    try {
      await invoke("set_control_pin", { pin, active: !currentState, expectedSessionId });
      if (useSettingsStore.getState().serialSessionId === expectedSessionId && useSettingsStore.getState().connected) setter(!currentState);
    } catch (error) { toast.error(`${t("pin_toggle_error").replace("{pin}", pin)} ${error}`); }
    finally { pinPending.current.delete(pin); }
  };

  const handleSend = async () => {
    const sentText = text;
    const state = useSettingsStore.getState();
    if (!sentText || state.serialOperationPending) return;
    if (!state.connected) { toast.error(t("serial_not_connected")); return; }
    let bytes: Uint8Array | null = null;
    if (isHex) {
      const parsed = parseHexBytes(sentText);
      if (!parsed.ok) { toast.error(hexError ?? t("hex_error_empty")); return; }
      // Checksum sobre os bytes digitados, antes do fim de linha.
      bytes = new Uint8Array([...withChecksum(parsed.bytes, checksum), ...lineEndingBytes(lineEnding)]);
    }
    try {
      await sendAction(async () => {
        const expectedSessionId = useSettingsStore.getState().serialSessionId;
        if (bytes) {
          await sendSerialBytes(bytes, content => invoke<number>("write_serial_bytes", { content, expectedSessionId }));
        } else {
          const content = prepareSerialText(sentText, lineEnding);
          await sendSerialText(content, payload => invoke<number>("write_serial", { content: payload, expectedSessionId }));
        }
        setHistory(previous => [...previous.filter(item => item !== sentText).slice(-49), sentText]);
        setHistoryIndex(-1); setDraft("");
        setText(current => current === sentText ? "" : current);
      }, value => useSettingsStore.setState({ sendOperationPending: value }));
    } catch (error) { toast.error(`${t("serial_send_error")} ${error}`, { duration: 8000 }); }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleSend();
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (history.length === 0) return;

      if (historyIndex === -1) {
        setDraft(text);
        const newIndex = history.length - 1;
        setHistoryIndex(newIndex);
        setText(history[newIndex]);
      } else {
        const newIndex = Math.max(0, historyIndex - 1);
        setHistoryIndex(newIndex);
        setText(history[newIndex]);
      }
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (historyIndex === -1) return;
      const newIndex = historyIndex + 1;
      if (newIndex >= history.length) {
        setHistoryIndex(-1);
        setText(draft);
      } else {
        setHistoryIndex(newIndex);
        setText(history[newIndex]);
      }
    }
  };

  const handleClear = () => {
    window.dispatchEvent(new Event("terminal:clear"));
  };

  const sendDisabled = !connected || serialOperationPending || sendOperationPending || !text || Boolean(hexError);
  const pinsEnabled = connected && !serialOperationPending;

  return (
    <div className="min-h-14 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center px-4 py-2 gap-x-3 gap-y-2 shrink-0 transition-colors duration-300">
      <div className="flex items-center gap-2">
        <Tooltip text={t("clean_tooltip")}>
          <button
            type="button"
            onClick={handleClear}
            className="
                  p-2 rounded-md transition-all duration-200
                  text-slate-500 hover:text-red-500 dark:text-slate-400 dark:hover:text-red-400
                  hover:bg-red-500/10 hover:shadow-[0_0_15px_rgba(248,113,113,0.15)]
                  active:scale-95
              "
            aria-label={t("clean_tooltip")}
          >
            <Eraser size={18} />
          </button>
        </Tooltip>

        <div className="h-6 w-px bg-slate-300 dark:bg-slate-700" />

        <Tooltip text={t(localEcho ? "echo_tooltip_on" : "echo_tooltip_off")}>
          <button
            type="button"
            onClick={toggleLocalEcho}
            className={`
                  relative flex items-center gap-2 px-3 py-1.5 rounded-md border transition-all duration-200 group
                  ${
                    localEcho
                      ? "bg-blue-500/10 border-blue-500/50 text-blue-600 dark:text-blue-400 shadow-[0_0_10px_rgba(59,130,246,0.15)]"
                      : "bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-slate-400 dark:hover:border-slate-600 hover:text-slate-800 dark:hover:text-slate-300"
                  }
              `}
            aria-pressed={localEcho}
          >
            <Repeat2
              size={14}
              className={`transition-transform duration-300 ${localEcho ? "rotate-180" : "rotate-0"}`}
            />

            <span className="text-xs font-bold font-mono tracking-wide">{t("echo_label")}</span>

            <div
              className={`
                  absolute -top-1 -right-1 w-2 h-2 rounded-full border border-slate-200 dark:border-slate-900 transition-all duration-300
                  ${localEcho ? "bg-blue-500 scale-100" : "bg-slate-400 dark:bg-slate-700 scale-0 opacity-0"}
              `}
            />
          </button>
        </Tooltip>
      </div>

      <div className="flex-1 min-w-[16rem] flex flex-wrap items-center gap-2">
        <div role="group" aria-label={t("send_format_label")} title={t("send_format_label")}
          className="flex shrink-0 bg-slate-100 dark:bg-slate-950 rounded-md p-0.5 border border-slate-300 dark:border-slate-700">
          {(["TXT", "HEX"] as const).map(format => (
            <button key={format} type="button" aria-pressed={sendFormat === format} onClick={() => setSendFormat(format)}
              className={`px-2 py-1 text-xs font-bold font-mono rounded transition-colors ${sendFormat === format ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm" : "text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"}`}>
              {format}
            </button>
          ))}
        </div>
        <div className="flex-1 min-w-[10rem] relative">
          <input
            ref={inputRef}
            type="text"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
            }}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={t(isHex ? "input_placeholder_hex" : "input_placeholder_ascii")}
            aria-label={t(isHex ? "input_placeholder_hex" : "input_placeholder_ascii")}
            aria-invalid={Boolean(hexError)}
            aria-describedby={isHex ? "serial-send-hex-status" : undefined}
            spellCheck={false}
            className={`w-full bg-slate-50 dark:bg-slate-950 border text-slate-800 dark:text-slate-200 text-sm rounded-md pl-3 ${isHex ? (checksumPreview ? "pr-44" : "pr-24") : "pr-8"} py-2 focus:outline-none font-mono transition-colors placeholder:text-slate-500 dark:placeholder:text-slate-500 ${hexError ? "border-red-500 focus:border-red-500" : "border-slate-300 dark:border-slate-700 focus:border-blue-500"}`}
          />
          {isHex ? (
            <span id="serial-send-hex-status" aria-live="polite"
              className={`absolute right-2 top-1/2 -translate-y-1/2 text-xs font-mono ${hexError ? "text-red-600 dark:text-red-400" : "text-slate-500 dark:text-slate-400"}`}>
              {hexError ? <span className="sr-only">{hexError}</span> : null}
              {hexError ? "!" : hexCount !== null ? `${checksumPreview ? `+ ${checksumPreview} · ` : ""}${t("send_bytes_count").replace("{n}", String(hexCount))}` : ""}
            </span>
          ) : (
            <div className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-600" aria-hidden="true">
              <CornerDownLeft size={14} />
            </div>
          )}
          {hexError && (
            <div className="absolute left-0 -top-6 text-xs text-red-600 dark:text-red-400 bg-white dark:bg-slate-900 px-1 rounded pointer-events-none" aria-hidden="true">
              {hexError}
            </div>
          )}
        </div>

        {isHex && <ChecksumPicker compact value={checksum} onChange={setSendChecksum} />}

        <div className="relative group shrink-0">
          <div className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 group-hover:text-blue-500 transition-colors pointer-events-none">
            <CornerDownLeft size={14} />
          </div>

          <Tooltip text={t("line_ending_tooltip")}>
            <select
              value={lineEnding}
              onChange={(e) => setLineEnding(e.target.value as LineEnding)}
              className="appearance-none bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-mono font-bold rounded-md
                            pl-9 pr-8 py-1.5
                            outline-none
                            focus:border-blue-500 focus:ring-1 focus:ring-blue-500/20
                            transition-all cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-900 min-w-[110px]"
              aria-label={t("line_ending_tooltip")}
            >
              <option value="NONE">{t("line_ending_none")}</option>
              <option value="LF">LF (\n)</option>
              <option value="CRLF">CRLF (\r\n)</option>
            </select>
          </Tooltip>

          <div className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-600 pointer-events-none group-focus-within:text-blue-500">
            <ChevronDown size={12} strokeWidth={2.5} />
          </div>
        </div>

        <Tooltip text={t("send_tooltip")}>
          <button
            type="button"
            onClick={handleSend}
            disabled={sendDisabled}
            className="
                  group relative flex shrink-0 items-center justify-center p-2 rounded-md
                  bg-gradient-to-b from-blue-500 to-blue-600
                  enabled:hover:from-blue-400 enabled:hover:to-blue-500
                  border-b-2 border-blue-800 enabled:hover:border-blue-700
                  enabled:active:border-b-0 enabled:active:translate-y-0.5
                  shadow-lg shadow-blue-900/40
                  transition-all duration-100 ease-out
                  disabled:from-slate-300 disabled:to-slate-300 disabled:border-slate-400 disabled:shadow-none disabled:cursor-not-allowed
                  dark:disabled:from-slate-700 dark:disabled:to-slate-700 dark:disabled:border-slate-800
              "
            aria-label={t("send_tooltip")}
          >
            <Send
              size={18}
              className="text-white drop-shadow-sm group-enabled:group-active:translate-x-0.5 group-enabled:group-active:-translate-y-0.5 transition-transform"
            />
          </button>
        </Tooltip>
      </div>

      <div className="flex items-center gap-3 bg-slate-50 dark:bg-slate-950 px-2 py-1 rounded-md border border-slate-300 dark:border-slate-800">
        <LedIndicator
          active={dtrState}
          color="yellow"
          label="DTR"
          interactive={pinsEnabled}
          title={t("pin_tooltip").replace("{pin}", "DTR")}
          onClick={() => togglePin("DTR", dtrState, setDtrState)}
        />
        <LedIndicator
          active={rtsState}
          color="yellow"
          label="RTS"
          interactive={pinsEnabled}
          title={t("pin_tooltip").replace("{pin}", "RTS")}
          onClick={() => togglePin("RTS", rtsState, setRtsState)}
        />

        <div className="w-px h-6 bg-slate-300 dark:bg-slate-800 mx-1"></div>

        <LedIndicator active={txActive} color="purple" label="TX" />
        <LedIndicator active={rxActive} color="green" label="RX" />
      </div>
    </div>
  );
}
