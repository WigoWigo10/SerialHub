import { create } from 'zustand';
import type { Indicator } from '../lib/activityIndicators';

/**
 * Resumo publicado pelas telas cujo estado é local (Bluetooth LE e Spy / Bridge)
 * para a barra de atividades. Não é persistido.
 */
interface ActivityStatusState {
  bluetooth: Indicator | null;
  bridge: Indicator | null;
  setIndicator: (key: 'bluetooth' | 'bridge', value: Indicator | null) => void;
}

export const useActivityStatusStore = create<ActivityStatusState>((set) => ({
  bluetooth: null,
  bridge: null,
  setIndicator: (key, value) => set({ [key]: value } as Pick<ActivityStatusState, typeof key>),
}));
