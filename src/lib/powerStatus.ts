// Interpretação do estado de energia do Painel, independente de React.
// Campos null significam "o sistema não informou"; nada é deduzido além disso.

export type PowerStatus = {
  ac_online: boolean | null;
  battery_present: boolean | null;
  charging: boolean | null;
  percent: number | null;
  remaining_seconds: number | null;
  battery_saver: boolean | null;
};

export type PowerStateKey =
  | "dash_waiting_stats" | "dash_power_unavailable" | "dash_no_battery" | "dash_charging"
  | "dash_discharging" | "dash_battery_full" | "dash_battery_paused" | "dash_charge_unknown";

export type PowerLevel = "low" | "medium" | "ok";

export interface PowerView {
  /** Ainda não houve leitura do sistema. */
  waiting: boolean;
  hasBattery: boolean;
  charging: boolean;
  percent: number | null;
  state: PowerStateKey;
  source: "dash_ac_power" | "dash_battery" | "dash_power_unavailable";
  /** Nível da carga; null sem porcentagem conhecida. */
  level: PowerLevel | null;
  low: boolean;
}

export const LOW_BATTERY_PERCENT = 20;
const MEDIUM_BATTERY_PERCENT = 50;

/**
 * `waiting`: nenhuma leitura do sistema chegou ainda.
 * `status` null/ausente após a leitura: o sistema não forneceu o estado de energia.
 */
export function describePower(status: PowerStatus | null | undefined, waiting: boolean): PowerView {
  const hasBattery = status?.battery_present === true;
  const charging = status?.charging === true;
  const percent = status?.percent ?? null;

  let state: PowerStateKey = waiting ? "dash_waiting_stats" : "dash_power_unavailable";
  if (status?.battery_present === false) state = "dash_no_battery";
  if (hasBattery) {
    if (charging) state = "dash_charging";
    else if (status?.ac_online === false) state = "dash_discharging";
    else if (status?.ac_online === true && status.charging === false) {
      state = percent === 100 ? "dash_battery_full" : "dash_battery_paused";
    } else state = "dash_charge_unknown";
  }

  const source = status?.ac_online === true ? "dash_ac_power"
    : status?.ac_online === false && hasBattery ? "dash_battery" : "dash_power_unavailable";

  const level: PowerLevel | null = percent === null ? null
    : percent < LOW_BATTERY_PERCENT ? "low" : percent < MEDIUM_BATTERY_PERCENT ? "medium" : "ok";

  return { waiting, hasBattery, charging, percent, state, source, level, low: hasBattery && !charging && level === "low" };
}

/** Autonomia curta ("1 h 5 min"); abaixo de 1 minuto usa o texto traduzido recebido. */
export function formatRemaining(seconds: number, lessThanMinute: string): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) return lessThanMinute;
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes} min` : `${hours} h ${minutes % 60} min`;
}
