import { useState } from "react";
import { useLanguage } from "../../hooks/useLanguage";
import { parseHexBytes } from "../../lib/serialActions";
import { CHECKSUMS, CHECKSUM_IDS, checkFrame, checksumBytes, checksumValue, formatHex, type ChecksumChoice } from "../../lib/checksum";
import { ChecksumPicker } from "../ui/ChecksumPicker";

/**
 * Calculadora para conferir quadros: o usuário escolhe os bytes (colados ou
 * selecionados no terminal). O app não decide onde um quadro começa ou termina.
 */
export function ChecksumPanel({ getSelection }: { getSelection: () => string }) {
  const { t } = useLanguage();
  const [format, setFormat] = useState<"HEX" | "TXT">("HEX");
  const [text, setText] = useState("");
  const [choice, setChoice] = useState<ChecksumChoice | null>({ algorithm: "crc16-modbus", swap: false });
  const parsed = format === "HEX" ? (text.trim() ? parseHexBytes(text) : null) : (text ? { ok: true as const, bytes: new TextEncoder().encode(text) } : null);
  const bytes = parsed?.ok ? parsed.bytes : null;
  const check = bytes && choice ? checkFrame(bytes, choice) : null;
  const width = choice ? CHECKSUMS[choice.algorithm].width : 0;

  return (
    <section aria-label={t("checksum_panel")} className="shrink-0 space-y-2 border-t border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-700 dark:text-slate-200">{t("checksum_panel")}</span>
        <div role="group" aria-label={t("send_format_label")} className="flex overflow-hidden rounded-md border border-slate-300 dark:border-slate-700">
          {(["HEX", "TXT"] as const).map(value => (
            <button key={value} type="button" aria-pressed={format === value} onClick={() => setFormat(value)}
              className={`px-2 py-0.5 font-mono font-bold ${format === value ? "bg-slate-200 text-slate-900 dark:bg-slate-700 dark:text-white" : "text-slate-600 dark:text-slate-400"}`}>{value}</button>
          ))}
        </div>
        <button type="button" onClick={() => setText(getSelection())}
          className="rounded-md border border-slate-300 px-2 py-0.5 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">{t("checksum_use_selection")}</button>
        <span className="text-slate-500 dark:text-slate-400">{bytes ? t("send_bytes_count").replace("{n}", String(bytes.length)) : ""}</span>
      </div>
      <textarea value={text} onChange={event => setText(event.target.value)} rows={2} spellCheck={false}
        aria-label={t("checksum_input")} placeholder={t(format === "HEX" ? "input_placeholder_hex" : "input_placeholder_ascii")}
        aria-invalid={parsed && !parsed.ok ? true : undefined}
        className={`w-full resize-y rounded-md border bg-white px-2 py-1 font-mono text-xs dark:bg-slate-950 ${parsed && !parsed.ok ? "border-red-500" : "border-slate-300 dark:border-slate-700"}`} />
      {parsed && !parsed.ok && <p role="alert" className="text-red-600 dark:text-red-400">{t(parsed.error === "odd" ? "hex_error_odd" : "checksum_invalid_hex")}</p>}
      {bytes && (
        <>
          <table className="w-full max-w-xl font-mono">
            <caption className="text-left text-slate-500 dark:text-slate-400">{t("checksum_table_caption").replace("{n}", String(bytes.length))}</caption>
            <thead><tr className="text-left text-slate-500 dark:text-slate-400">
              <th className="pr-3 font-normal">{t("checksum_algorithm")}</th><th className="pr-3 font-normal">{t("checksum_value")}</th><th className="font-normal">{t("checksum_frame_bytes")}</th>
            </tr></thead>
            <tbody>
              {CHECKSUM_IDS.map(algorithm => {
                const { label, width: size } = CHECKSUMS[algorithm];
                return (
                  <tr key={algorithm} className={choice?.algorithm === algorithm ? "font-semibold text-blue-700 dark:text-blue-300" : "text-slate-700 dark:text-slate-300"}>
                    <td className="pr-3">{label}</td>
                    <td className="pr-3">0x{checksumValue(algorithm, bytes).toString(16).toUpperCase().padStart(size * 2, "0")}</td>
                    <td>{formatHex(checksumBytes({ algorithm, swap: choice?.algorithm === algorithm && choice.swap }, bytes))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-700 dark:text-slate-300">{t("checksum_check_frame")}</span>
            <ChecksumPicker compact value={choice} onChange={setChoice} />
            {check && (
              <span role="status" className={check.ok ? "font-semibold text-emerald-700 dark:text-emerald-400" : "font-semibold text-red-700 dark:text-red-400"}>
                {check.ok ? t("checksum_frame_ok").replace("{n}", String(width))
                  : check.reason === "short" ? t("checksum_frame_short")
                  : t("checksum_frame_bad").replace("{expected}", formatHex(check.expected)).replace("{received}", formatHex(check.received))}
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
