import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { transitionTheme } from '../lib/themeTransition';
import type { SerialConnectionState, SerialReconnectState } from '../lib/serialConnection';
import type { SerialRecordingState } from '../lib/serialConnection';
import type { SerialParameters, LineEnding } from '../lib/serialActions';
import type { SerialMacro } from '../lib/serialMacros';
import type { HighlightRule } from '../lib/terminalHighlight';
import type { TriggerFire, TriggerRule } from '../lib/serialTriggers';
import type { ChecksumChoice } from '../lib/checksum';
import type { FrameProfile } from '../lib/serialFrames';

/** Aceita só um estado de reconexão bem formado vindo do backend. */
export function reconnectState(value: unknown): SerialReconnectState | null {
  if (!value || typeof value !== 'object') return null;
  const state = value as Partial<SerialReconnectState>;
  return typeof state.port_name === 'string' && Number.isSafeInteger(state.attempt) && Number.isFinite(state.deadline_ms)
    ? { port_name: state.port_name, attempt: state.attempt!, deadline_ms: state.deadline_ms! }
    : null;
}

export type ThemePreference = 'dark' | 'light' | 'system';

/** Valores padrão das preferências do Monitor e do Painel. */
export const DISPLAY_DEFAULTS = {
  viewMode: 'ASCII' as 'ASCII' | 'HEX',
  localEcho: false,
  showTimestamp: false,
  lineEnding: 'CRLF' as LineEnding,
  sendFormat: 'TXT' as 'TXT' | 'HEX',
  terminalFontSize: 14,
};

export const TERMINAL_FONT_MIN = 8;
export const TERMINAL_FONT_MAX = 32;
export function clampTerminalFont(size: number): number {
  return Number.isFinite(size) ? Math.min(TERMINAL_FONT_MAX, Math.max(TERMINAL_FONT_MIN, Math.round(size))) : DISPLAY_DEFAULTS.terminalFontSize;
}

/**
 * Migra o estado persistido. Versão 0 só tinha `theme`; a preferência
 * explícita passa a ser `themePreference`, preservando o tema escolhido.
 */
export function migrateSettings(persisted: unknown, version: number): Record<string, unknown> {
  const state = persisted && typeof persisted === 'object' ? { ...(persisted as Record<string, unknown>) } : {};
  if (version < 1 && !Object.prototype.hasOwnProperty.call(state, 'themePreference')) {
    state.themePreference = state.theme === 'light' ? 'light' : 'dark';
  }
  return state;
}

/** Alto contraste efetivo: escolha explícita ou, sem ela, a preferência do sistema. */
export function effectiveHighContrast(state: { highContrast: boolean | null; systemPrefersContrast: boolean }): boolean {
  return state.highContrast ?? state.systemPrefersContrast;
}

export type ActivityMode = 'SERIAL' | 'SETTINGS' | 'DASHBOARD' | 'BLUETOOTH' | 'SPY' | 'MQTT';
const RESTORABLE_MODES: readonly ActivityMode[] = ['SERIAL', 'DASHBOARD', 'BLUETOOTH', 'SPY', 'MQTT'];

/** Tela salva para a próxima abertura; Configurações e valores desconhecidos voltam ao Monitor Serial. */
export function restorableMode(value: unknown): ActivityMode {
  return typeof value === 'string' && (RESTORABLE_MODES as readonly string[]).includes(value) ? value as ActivityMode : 'SERIAL';
}

interface SettingsState {
  /** Tema aplicado (resolvido). */
  theme: 'dark' | 'light';
  /** Escolha do usuário; 'system' acompanha o Windows. */
  themePreference: ThemePreference;
  /** Alto contraste escolhido; null acompanha `prefers-contrast: more` do sistema. */
  highContrast: boolean | null;
  /** Preferência de contraste do sistema (não persistida). */
  systemPrefersContrast: boolean;
  setHighContrast: (value: boolean | null) => void;
  applySystemContrast: (more: boolean) => void;
  viewMode: 'ASCII' | 'HEX';
  localEcho: boolean;
  showTimestamp: boolean;
  language: 'pt-BR' | 'en-US' | 'es';
  lineEnding: LineEnding;
  setLineEnding: (ending: LineEnding) => void;
  sendFormat: 'TXT' | 'HEX';
  setSendFormat: (format: 'TXT' | 'HEX') => void;
  terminalFontSize: number;
  setTerminalFontSize: (size: number) => void;
  /** Macros globais do Monitor Serial (dado persistido: validar ao ler). */
  macros: SerialMacro[];
  setMacros: (macros: SerialMacro[]) => void;
  /** Regras de destaque do terminal; validadas na leitura (`sanitizeHighlightRules`). */
  highlightRules: HighlightRule[];
  setHighlightRules: (rules: HighlightRule[]) => void;
  /** Gatilhos; validados na leitura (`sanitizeTriggerRules`). */
  /** Checksum do envio em HEX; null = nenhum. Validado na leitura (`readChecksumChoice`). */
  sendChecksum: ChecksumChoice | null;
  setSendChecksum: (choice: ChecksumChoice | null) => void;
  triggers: TriggerRule[];
  setTriggers: (rules: TriggerRule[]) => void;
  /** Perfis de quadro; guardados como vieram e validados em cada leitura. */
  frameProfiles: FrameProfile[];
  setFrameProfiles: (profiles: FrameProfile[]) => void;
  /** Interruptor geral, lembrado entre sessões do app. */
  triggersEnabled: boolean;
  setTriggersEnabled: (enabled: boolean) => void;
  /** Últimos disparos (não persistidos) e total da sessão Serial atual. */
  triggerLog: TriggerFire[];
  triggerSessionFires: number;
  recordTriggerFire: (fire: TriggerFire, limit: number) => void;
  resetTriggerSession: () => void;
  /** Incrementado quando um gatilho pede para pausar a rolagem do terminal. */
  scrollPauseRequest: number;
  macrosOpen: boolean;
  setMacrosOpen: (open: boolean) => void;

  connected: boolean;
  serialRevision: number;
  serialSessionId: number;
  serialError: string | null;
  serialReconnecting: SerialReconnectState | null;
  /** Reabrir automaticamente a porta perdida (aplicado no backend). */
  autoReconnect: boolean;
  setAutoReconnect: (enabled: boolean) => void;
  applySerialConnection: (snapshot: SerialConnectionState) => void;
  activePort: string | null;
  connectionStartTime: number | null;
  isRecording: boolean;
  recordingRevision: number;
  recordingPath: string | null;
  recordingError: string | null;
  applySerialRecording: (snapshot: SerialRecordingState) => void;
  serialParameters: SerialParameters;
  serialOperationPending: boolean;
  serialDisconnectPending: boolean;
  recordingOperationPending: boolean;
  sendOperationPending: boolean;
  
  txBytes: number;
  rxBytes: number;

  activityMode: ActivityMode;
  isSidebarOpen: boolean;

  setTheme: (theme: 'dark' | 'light') => void;
  setThemePreference: (preference: ThemePreference, systemDark?: boolean) => void;
  applySystemTheme: (dark: boolean) => void;
  resetDisplayPreferences: () => void;
  setLanguage: (lang: 'pt-BR' | 'en-US' | 'es') => void;
  setViewMode: (mode: 'ASCII' | 'HEX') => void;
  toggleLocalEcho: () => void;
  toggleTimestamp: () => void;
  
  setConnected: (status: boolean) => void;
  setActivePort: (port: string | null) => void;
  setRecording: (status: boolean) => void;
  
  addTxBytes: (bytes: number) => void;
  addRxBytes: (bytes: number) => void;
  resetCounters: () => void;

  setActivityMode: (mode: ActivityMode) => void;
  toggleSidebar: () => void;
  setSidebarOpen: (isOpen: boolean) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      themePreference: 'dark',
      highContrast: null,
      systemPrefersContrast: false,
      setHighContrast: (highContrast) => set({ highContrast }),
      applySystemContrast: (systemPrefersContrast) => set({ systemPrefersContrast }),
      viewMode: 'ASCII',
      localEcho: false,
      showTimestamp: false,
      language: 'pt-BR',
      lineEnding: 'CRLF',
      setLineEnding: (lineEnding) => set({ lineEnding }),
      sendFormat: 'TXT',
      setSendFormat: (sendFormat) => set({ sendFormat }),
      terminalFontSize: 14,
      setTerminalFontSize: (size) => set({ terminalFontSize: clampTerminalFont(size) }),
      macros: [],
      setMacros: (macros) => set({ macros }),
      highlightRules: [],
      setHighlightRules: (highlightRules) => set({ highlightRules }),
      sendChecksum: null,
      setSendChecksum: (sendChecksum) => set({ sendChecksum }),
      triggers: [],
      setTriggers: (triggers) => set({ triggers }),
      frameProfiles: [],
      setFrameProfiles: (frameProfiles) => set({ frameProfiles }),
      triggersEnabled: true,
      setTriggersEnabled: (triggersEnabled) => set({ triggersEnabled }),
      triggerLog: [],
      triggerSessionFires: 0,
      recordTriggerFire: (fire, limit) => set(state => ({
        triggerLog: [fire, ...state.triggerLog].slice(0, limit),
        triggerSessionFires: state.triggerSessionFires + 1,
      })),
      resetTriggerSession: () => set({ triggerSessionFires: 0 }),
      scrollPauseRequest: 0,
      macrosOpen: false,
      setMacrosOpen: (macrosOpen) => set({ macrosOpen }),

      connected: false,
      serialRevision: -1,
      serialSessionId: 0,
      serialError: null,
      serialReconnecting: null,
      autoReconnect: true,
      setAutoReconnect: (autoReconnect) => set({ autoReconnect }),
      applySerialConnection: (snapshot) => set(state => {
        if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0
          || !Number.isSafeInteger(snapshot.session_id) || snapshot.session_id < 0
          || snapshot.revision <= state.serialRevision) return state;
        const newSession = snapshot.connected && snapshot.session_id !== state.serialSessionId;
        const disconnected = !snapshot.connected && state.connected;
        return {
          serialRevision: snapshot.revision,
          serialSessionId: snapshot.session_id,
          serialError: snapshot.error,
          serialReconnecting: snapshot.connected ? null : reconnectState(snapshot.reconnecting),
          connected: snapshot.connected,
          activePort: snapshot.connected ? snapshot.port_name : null,
          connectionStartTime: snapshot.connected ? (newSession ? Date.now() : state.connectionStartTime) : null,
          ...((newSession || disconnected) ? { txBytes: 0, rxBytes: 0 } : {}),
        };
      }),
      activePort: null,
      connectionStartTime: null,
      isRecording: false,
      recordingRevision: -1,
      recordingPath: null,
      recordingError: null,
      serialParameters: { baud: 115200, data: 8, stop: 1, parity: 'None', flow: 'None' },
      serialOperationPending: false,
      serialDisconnectPending: false,
      recordingOperationPending: false,
      sendOperationPending: false,
      applySerialRecording: (snapshot) => set(state => {
        if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 || snapshot.revision <= state.recordingRevision) return state;
        return { recordingRevision: snapshot.revision, isRecording: snapshot.recording,
          recordingPath: snapshot.path, recordingError: snapshot.error };
      }),

      txBytes: 0,
      rxBytes: 0,

      activityMode: 'SERIAL',
      isSidebarOpen: true,

      setTheme: (theme) => {
        set({ themePreference: theme });
        transitionTheme(theme, get().theme, () => set({ theme }));
      },
      setThemePreference: (preference, systemDark) => {
        set({ themePreference: preference });
        const theme = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
        transitionTheme(theme, get().theme, () => set({ theme }));
      },
      applySystemTheme: (dark) => {
        if (get().themePreference !== 'system') return;
        const theme = dark ? 'dark' : 'light';
        transitionTheme(theme, get().theme, () => set({ theme }));
      },
      resetDisplayPreferences: () => set({ ...DISPLAY_DEFAULTS }),
      setLanguage: (lang) => set({ language: lang }),
      setViewMode: (mode) => set({ viewMode: mode }),
      toggleLocalEcho: () => set((state) => ({ localEcho: !state.localEcho })),
      toggleTimestamp: () => set((state) => ({ showTimestamp: !state.showTimestamp })),
      
      setConnected: (status) => set({
        connected: status,
        connectionStartTime: status ? Date.now() : null,
        txBytes: 0,
        rxBytes: 0,
      }),

      setActivePort: (port) => set({ activePort: port }),
      setRecording: (status) => set({ isRecording: status }),

      addTxBytes: (bytes) => set((state) => ({ txBytes: state.txBytes + bytes })),
      addRxBytes: (bytes) => set((state) => ({ rxBytes: state.rxBytes + bytes })),
      resetCounters: () => set({ txBytes: 0, rxBytes: 0 }),

      setActivityMode: (mode) => set({ activityMode: mode }),
      toggleSidebar: () => set((state) => ({ isSidebarOpen: !state.isSidebarOpen })),
      setSidebarOpen: (isOpen) => set({ isSidebarOpen: isOpen }),
    }),
    {
      name: 'serialhub-settings',
      version: 1,
      migrate: (persisted, version) => migrateSettings(persisted, version) as unknown as SettingsState,
      partialize: (state) => ({ 
        theme: state.theme,
        themePreference: state.themePreference,
        highContrast: state.highContrast,
        viewMode: state.viewMode,
        localEcho: state.localEcho,
        showTimestamp: state.showTimestamp,
        language: state.language,
        lineEnding: state.lineEnding,
        sendFormat: state.sendFormat,
        terminalFontSize: state.terminalFontSize,
        macros: state.macros,
        highlightRules: state.highlightRules,
        triggers: state.triggers,
        frameProfiles: state.frameProfiles,
        sendChecksum: state.sendChecksum,
        triggersEnabled: state.triggersEnabled,
        autoReconnect: state.autoReconnect,
        macrosOpen: state.macrosOpen,
        isSidebarOpen: state.isSidebarOpen,
        activityMode: restorableMode(state.activityMode),
      }),
      // Dado persistido é externo: a tela salva é validada antes de ser usada.
      merge: (persisted, current) => {
        const { dashboardRefreshRate: _removed, ...saved } = (persisted && typeof persisted === 'object' ? persisted : {}) as Partial<SettingsState> & { dashboardRefreshRate?: unknown };
        return {
          ...current, ...saved,
          activityMode: restorableMode(saved.activityMode),
          highContrast: typeof saved.highContrast === 'boolean' ? saved.highContrast : null,
          autoReconnect: typeof saved.autoReconnect === 'boolean' ? saved.autoReconnect : current.autoReconnect,
          triggersEnabled: typeof saved.triggersEnabled === 'boolean' ? saved.triggersEnabled : current.triggersEnabled,
          systemPrefersContrast: current.systemPrefersContrast,
        };
      },
    }
  )
);
