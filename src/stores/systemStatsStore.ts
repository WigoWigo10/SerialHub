import { create } from 'zustand';
import { appendCpuSample, type SystemStats } from '../lib/systemStats';

/**
 * Última leitura de `system-stats` e histórico de CPU, mantidos fora do Painel
 * para que sair e voltar à tela não zere o gráfico nem mostre "aguardando".
 */
interface SystemStatsState {
  stats: SystemStats | null;
  cpuHistory: number[];
  apply: (stats: SystemStats) => void;
}

export const useSystemStatsStore = create<SystemStatsState>((set) => ({
  stats: null,
  cpuHistory: [],
  apply: (stats) => set(state => ({ stats, cpuHistory: appendCpuSample(state.cpuHistory, stats.cpu_load) })),
}));
