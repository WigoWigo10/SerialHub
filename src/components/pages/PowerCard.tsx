import { Battery, BatteryCharging, BatteryWarning, Plug } from "lucide-react";
import type { LanguageKey } from "../../i18n/translations";
import { describePower, formatRemaining, type PowerLevel, type PowerStatus } from "../../lib/powerStatus";

export type { PowerStatus };

const fills: Record<PowerLevel, string> = { low: "bg-rose-500", medium: "bg-amber-500", ok: "bg-emerald-500" };
const iconTones: Record<PowerLevel | "none", string> = {
  low: "bg-rose-500/10 text-rose-700 dark:text-rose-400",
  medium: "bg-amber-500/10 text-amber-800 dark:text-amber-400",
  ok: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  none: "bg-slate-500/10 text-slate-600 dark:text-slate-400",
};

export function PowerCard({
  status, waiting, t,
}: {
  status: PowerStatus | null | undefined;
  /** Nenhuma leitura do sistema chegou ainda. */
  waiting: boolean;
  t: (key: LanguageKey) => string;
}) {
  const view = describePower(status, waiting);
  // Carregando, a cor acompanha o estado (verde); sem carregar, acompanha o nível.
  const tone: PowerLevel | null = view.charging ? "ok" : view.level;
  const Icon = view.hasBattery ? (view.charging ? BatteryCharging : view.low ? BatteryWarning : Battery) : Plug;
  const remaining = status?.remaining_seconds ?? null;
  const saver = status?.battery_saver ?? null;
  const stateText = [t(view.state), view.low ? t("dash_battery_low") : ""].filter(Boolean).join(" · ");
  const showDetails = !view.waiting && status && (view.hasBattery || status.ac_online !== null);

  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className={`shrink-0 rounded-lg p-2.5 ${iconTones[view.hasBattery && tone ? tone : "none"]}`}>
            <Icon size={20} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">{t(view.hasBattery ? "dash_battery" : "dash_power")}</h3>
            <p role={view.low ? "status" : undefined} className={`mt-0.5 text-xs ${view.low ? "font-semibold text-rose-700 dark:text-rose-300" : "text-slate-600 dark:text-slate-400"}`}>{stateText}</p>
          </div>
        </div>
        <span className="font-mono text-2xl font-bold tabular-nums">{view.percent !== null ? `${view.percent}%` : view.waiting ? "—" : ""}</span>
      </div>
      {view.percent !== null && (
        <div
          className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
          role="meter"
          aria-label={t("dash_battery_level")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={view.percent}
          aria-valuetext={`${view.percent}% · ${stateText}`}
        >
          <div className={`h-full rounded-full ${fills[tone ?? "ok"]}`} style={{ width: `${view.percent}%` }} />
        </div>
      )}
      {showDetails && (
        <dl className={`flex flex-wrap gap-x-6 gap-y-3 text-xs ${view.hasBattery ? "mt-4 border-t border-slate-100 pt-3 dark:border-slate-800" : "mt-3"}`}>
          <div>
            <dt className="text-slate-600 dark:text-slate-400">{t("dash_power_source")}</dt>
            <dd className="mt-1 font-semibold">{t(view.source)}</dd>
          </div>
          {saver !== null && (
            <div>
              <dt className="text-slate-600 dark:text-slate-400">{t("dash_battery_saver")}</dt>
              <dd className="mt-1 font-semibold">{t(saver ? "dash_power_on" : "dash_power_off")}</dd>
            </div>
          )}
          {remaining !== null && (
            <div>
              <dt className="text-slate-600 dark:text-slate-400">{t("dash_battery_remaining")}</dt>
              <dd className="mt-1 font-mono font-semibold tabular-nums">{formatRemaining(remaining, t("dash_remaining_under_minute"))}</dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}
