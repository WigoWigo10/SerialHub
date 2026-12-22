import { ArrowLeftRight } from "lucide-react";
import { useLanguage } from "../../hooks/useLanguage";
import { CHECKSUMS, CHECKSUM_IDS, isChecksumId, type ChecksumChoice } from "../../lib/checksum";

/** Algoritmo de checksum e inversão da ordem de bytes; usado no envio e nas macros HEX. */
export function ChecksumPicker({ value, onChange, disabled, id, compact }: {
  value: ChecksumChoice | null;
  onChange: (value: ChecksumChoice | null) => void;
  disabled?: boolean;
  id?: string;
  compact?: boolean;
}) {
  const { t } = useLanguage();
  const field = compact
    ? "rounded-md border border-slate-300 bg-slate-50 px-1.5 py-1.5 font-mono text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
    : "w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200";
  const width = value ? CHECKSUMS[value.algorithm].width : 0;
  return (
    <div className="flex items-center gap-1">
      <select id={id} value={value?.algorithm ?? ""} disabled={disabled} aria-label={t("checksum_label")} title={t("checksum_label")}
        onChange={event => onChange(isChecksumId(event.target.value) ? { algorithm: event.target.value, swap: value?.swap ?? false } : null)}
        className={`${field} disabled:opacity-50`}>
        <option value="">{t("checksum_none")}</option>
        {CHECKSUM_IDS.map(algorithm => <option key={algorithm} value={algorithm}>{CHECKSUMS[algorithm].label}</option>)}
      </select>
      {width > 1 && value && (
        <button type="button" aria-pressed={value.swap} disabled={disabled} onClick={() => onChange({ ...value, swap: !value.swap })}
          title={t("checksum_swap")} aria-label={t("checksum_swap")}
          className={`rounded-md border p-1.5 disabled:opacity-50 ${value.swap ? "border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-950/40 dark:text-blue-200" : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300"}`}>
          <ArrowLeftRight size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
