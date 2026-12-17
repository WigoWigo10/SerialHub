import type { PowerStatus } from './powerStatus';

export interface NetworkInterfaceTraffic {
  name: string;
  rx_bytes_per_second: number | null;
  tx_bytes_per_second: number | null;
}

/** Payload do evento `system-stats` (lib.rs). */
export interface SystemStats {
  cpu_load: number;
  mem_used: number;
  mem_total: number;
  cpu_brand: string;
  cpu_vendor: string;
  cpu_freq: number;
  cores_phys: number;
  cores_log: number;
  gpu_name: string;
  gpus?: { name: string; kind: 'integrated' | 'dedicated' | 'unknown' }[];
  ram_details: string;
  ram_speed: number;
  npu_name: string;
  power?: PowerStatus | null;
  net_name: string;
  net_interfaces?: NetworkInterfaceTraffic[];
  bt_detected: boolean;
}

export const CPU_HISTORY = 120;

/** Acrescenta uma amostra de CPU mantendo no máximo CPU_HISTORY valores finitos. */
export function appendCpuSample(history: readonly number[], load: number): number[] {
  if (!Number.isFinite(load)) return history as number[];
  const next = history.length >= CPU_HISTORY ? history.slice(history.length - CPU_HISTORY + 1) : history.slice();
  next.push(load);
  return next;
}

const rateOf = (item: NetworkInterfaceTraffic) => (item.rx_bytes_per_second ?? 0) + (item.tx_bytes_per_second ?? 0);

/**
 * Separa interfaces com tráfego (ordenadas pela taxa, maior primeiro) das sem
 * tráfego ou ainda sem medição (ordenadas pelo nome), para recolher estas.
 */
export function splitInterfaces(list: readonly NetworkInterfaceTraffic[]): { active: NetworkInterfaceTraffic[]; idle: NetworkInterfaceTraffic[] } {
  const active = list.filter(item => rateOf(item) > 0).sort((a, b) => rateOf(b) - rateOf(a) || a.name.localeCompare(b.name));
  const idle = list.filter(item => rateOf(item) <= 0).sort((a, b) => a.name.localeCompare(b.name));
  return { active, idle };
}
