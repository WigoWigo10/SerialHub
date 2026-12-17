import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { listenSafely } from "../lib/serialPresentation";
import { useSystemStatsStore } from "../stores/systemStatsStore";
import type { SystemStats } from "../lib/systemStats";

/** Mantém a store de leituras do sistema atualizada enquanto o app estiver aberto. */
export function useSystemStats() {
  useEffect(() => listenSafely<{ payload: SystemStats }>(
    receive => listen<SystemStats>("system-stats", receive),
    event => useSystemStatsStore.getState().apply(event.payload),
    error => console.error("Falha ao acompanhar leituras do sistema:", error),
  ), []);
}
