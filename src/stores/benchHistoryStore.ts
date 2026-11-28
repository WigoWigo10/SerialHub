import { create } from "zustand";
import type { CaptureSummary } from "../lib/benchCapture";

interface BenchHistory {
  summaries: CaptureSummary[];
  add: (summary: CaptureSummary) => void;
  remove: (id: string) => void;
}

export const useBenchHistoryStore = create<BenchHistory>(set => ({
  summaries: [],
  add: summary => set(({ summaries }) => ({
    summaries: [summary, ...summaries.filter(item => item.info.id !== summary.info.id)],
  })),
  remove: id => set(({ summaries }) => ({
    summaries: summaries.filter(item => item.info.id !== id),
  })),
}));
