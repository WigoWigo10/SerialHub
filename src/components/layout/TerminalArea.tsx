import { useShallow } from "zustand/react/shallow";
import { useEffect, useLayoutEffect, useRef, useState, useMemo } from "react";
import { createPortal } from "react-dom";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { listen } from "@tauri-apps/api/event";
import { 
  ArrowDown, 
  Terminal as TerminalIcon, 
  Check, 
  Eraser, 
  Activity, 
  ZoomIn, 
  Wifi, 
  Unplug,
  Search,
  Zap
} from "lucide-react";
import "@xterm/xterm/css/xterm.css";
import { useSettingsStore, clampTerminalFont, DISPLAY_DEFAULTS } from "../../stores/settingsStore";
import { formatTimeBadge } from "../../lib/serialPresentation";
import { useLanguage } from "../../hooks/useLanguage";
import { SerialPresentation, listenSafely } from "../../lib/serialPresentation";
import { extendTerminalSelection } from "../../lib/terminalSelection";
import toast from "react-hot-toast";
import { SerialAnalyzer } from "../bench/SerialAnalyzer";
import { ChecksumPanel } from "../bench/ChecksumPanel";
import { FramePanel } from "../bench/FramePanel";
import { SerialRecordButton } from "./SerialRecordButton";
import { HelpButton } from "../ui/HelpButton";
import { TerminalSearch } from "./TerminalSearch";
import { TerminalHighlighter } from "./terminalHighlighter";
import { compileHighlightRules, sanitizeHighlightRules, HIGHLIGHT_PALETTES } from "../../lib/terminalHighlight";

const SCROLLBACK_LINES = 10000;

interface ZoomFeedback {
  visible: boolean;
  size: number;
}

// Alto contraste: fundo e texto puros e cores ANSI ajustadas para ≥ 7:1.
const HIGH_CONTRAST_TERMINAL: Record<'dark' | 'light', ITheme> = {
  dark: {
    background: '#000000', foreground: '#ffffff', cursor: '#ffff00', cursorAccent: '#000000',
    selectionBackground: 'rgba(255, 255, 0, 0.35)',
    red: '#ff8080', green: '#5cff8a', yellow: '#ffff66', blue: '#99c2ff', magenta: '#ff99ff', cyan: '#66ffff',
    white: '#ffffff', brightBlack: '#c0c0c0', brightWhite: '#ffffff',
  },
  light: {
    background: '#ffffff', foreground: '#000000', cursor: '#000000', cursorAccent: '#ffffff',
    selectionBackground: 'rgba(0, 64, 200, 0.3)',
    red: '#a30000', green: '#005a1f', yellow: '#5c4300', blue: '#0033aa', magenta: '#80006b', cyan: '#004f5c',
    white: '#000000', brightBlack: '#333333', brightRed: '#a30000', brightGreen: '#005a1f', brightYellow: '#5c4300',
    brightBlue: '#0033aa', brightMagenta: '#80006b', brightCyan: '#004f5c', brightWhite: '#000000',
  },
};

function terminalTheme(theme: 'dark' | 'light', highContrast = false): ITheme {
  const base = baseTerminalTheme(theme);
  return highContrast ? { ...base, ...HIGH_CONTRAST_TERMINAL[theme] } : base;
}

function baseTerminalTheme(theme: 'dark' | 'light'): ITheme {
  const isDark = theme === 'dark';
  return {
    background: isDark ? '#020617' : '#ffffff',
    foreground: isDark ? '#f8fafc' : '#0f172a',
    cursor: isDark ? '#ffffff' : '#000000',
    cursorAccent: isDark ? '#000000' : '#ffffff',
    selectionBackground: isDark ? 'rgba(148, 163, 184, 0.25)' : 'rgba(59, 130, 246, 0.25)',
    black: '#000000',
    red: isDark ? '#ff5555' : '#ef4444',
    green: isDark ? '#50fa7b' : '#10b981',
    yellow: isDark ? '#f1fa8c' : '#f59e0b',
    blue: isDark ? '#bd93f9' : '#3b82f6',
    magenta: isDark ? '#ff79c6' : '#d946ef',
    cyan: isDark ? '#8be9fd' : '#06b6d4',
    white: '#bfbfbf',
    brightBlack: '#4d4d4d',
    brightRed: isDark ? '#ff6e6e' : '#f87171',
    brightGreen: isDark ? '#69ff94' : '#4ade80',
    brightYellow: isDark ? '#ffffa5' : '#fcd34d',
    brightBlue: isDark ? '#d6acff' : '#60a5fa',
    brightMagenta: isDark ? '#ff92df' : '#e879f9',
    brightCyan: isDark ? '#a4ffff' : '#22d3ee',
    brightWhite: '#e6e6e6',
  };
}

function StatusPill({ onOpen, openLabel, className, children }: {
  onOpen?: () => void; openLabel: string; className: string; children: React.ReactNode;
}) {
  // Com a barra lateral fechada a pílula vira um botão real para reabri-la.
  if (onOpen) return <button type="button" onClick={onOpen} title={openLabel} className={className}>{children}<span className="sr-only">{openLabel}</span></button>;
  return <div className={className}>{children}</div>;
}

export function TerminalArea() {
  const { t } = useLanguage();
  const serialSessionId = useSettingsStore(state => state.serialSessionId);
  const reconnectingPort = useSettingsStore(state => state.serialReconnecting?.port_name ?? null);
  const triggerFires = useSettingsStore(state => state.triggerSessionFires);
  const scrollPauseRequest = useSettingsStore(state => state.scrollPauseRequest);
  const terminalRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [showAnalyzer, setShowAnalyzer] = useState(false);
  const [showChecksum, setShowChecksum] = useState(false);
  const [showFrames, setShowFrames] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState(false);
  const [zoomFeedback, setZoomFeedback] = useState<ZoomFeedback>({ visible: false, size: 14 });
  const zoomTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  // Linhas que o xterm descartou do scrollback (contagem mínima: cada quebra
  // de linha com o buffer cheio remove uma linha antiga).
  const [trimmedLines, setTrimmedLines] = useState(0);
  const [searchTarget, setSearchTarget] = useState<{ term: Terminal; addon: SearchAddon } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchOpenRef = useRef(false);
  const openSearchRef = useRef<() => void>(() => {});
  const highlighterRef = useRef<TerminalHighlighter | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout>>();
  const linkRef = useRef({ connected: false, reconnecting: false, noted: null as string | null });
  const [dataVersion, setDataVersion] = useState(0);
  const dataTimer = useRef<ReturnType<typeof setTimeout>>();
  const [outputHost, setOutputHost] = useState<HTMLDivElement | null>(null);
  const trimmedRef = useRef(0);
  const trimmedFrame = useRef<number>();

  const { 
    localEcho,
    viewMode,
    showTimestamp,
    activePort, 
    connected,
    theme,
    highContrast,
    highlightRules,
    isSidebarOpen,
    setSidebarOpen,
  } = useSettingsStore(
    useShallow((state) => ({
      localEcho: state.localEcho,
      viewMode: state.viewMode,
      showTimestamp: state.showTimestamp,
      activePort: state.activePort,
      connected: state.connected,
      theme: state.theme,
      highContrast: state.highContrast ?? state.systemPrefersContrast,
      highlightRules: state.highlightRules,
      isSidebarOpen: state.isSidebarOpen,
      setSidebarOpen: state.setSidebarOpen,
    })),
  );

  const handleClear = () => {
    const term = xtermRef.current;
    if (!term) return;
    presentation.current.reset();
    // Place reset after already queued writes, before any subsequent RX writes.
    term.write('', () => {
      if (xtermRef.current !== term) return;
      term.reset();
      highlighterRef.current?.clear();
      trimmedRef.current = 0;
      setTrimmedLines(0);
      isUserAtBottomRef.current = true;
      setShowScrollBtn(false);
    });
  };

  const showTimestampRef = useRef(showTimestamp);
  const viewModeRef = useRef(viewMode);
  const localEchoRef = useRef(localEcho);
  const presentation = useRef(new SerialPresentation());
  const copyTimeout = useRef<ReturnType<typeof setTimeout>>();
  const isUserAtBottomRef = useRef(true);
  
  const [isReceiving, setIsReceiving] = useState(false);
  const [tempMessage, setTempMessage] = useState<string | null>(null);
  //const tempTimeoutRef = useRef<number | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout>>();

  useLayoutEffect(() => {
    const term = xtermRef.current;
    if (!term) return;
    term.options.theme = terminalTheme(theme, highContrast);
    term.options.minimumContrastRatio = highContrast ? 7 : 4.5;
  }, [theme, highContrast]);

  // Rules, theme or view changes always repaint every retained line.
  const compiledHighlights = useMemo(() => compileHighlightRules(sanitizeHighlightRules(highlightRules)), [highlightRules]);
  useEffect(() => {
    const palette = HIGHLIGHT_PALETTES[`${theme}${highContrast ? '-contrast' : ''}` as keyof typeof HIGHLIGHT_PALETTES];
    // HEX output has no line breaks, so line rules do not apply there.
    highlighterRef.current?.configure(compiledHighlights, viewMode === 'HEX' ? undefined : palette);
  }, [compiledHighlights, theme, highContrast, viewMode, searchTarget]);

  const currentStatus = useMemo(() => {
    if (tempMessage) return { text: tempMessage, color: "text-slate-400 dark:text-slate-500", icon: Eraser, animate: false };
    
    if (!connected && reconnectingPort) return { text: `${t('status_reconnecting')} ${reconnectingPort}`, color: "text-amber-600 dark:text-amber-400", icon: Activity, animate: true };
    if (!connected) return { text: t('disconnected'), color: "text-red-500", icon: Unplug, animate: false };
    
    if (isReceiving) return { text: t('receiving'), color: "text-emerald-500", icon: Activity, animate: true };
    
    const portText = activePort ? `${t('connected_status')}: ${activePort}` : t('connected_status');
    return { text: portText, color: "text-blue-500", icon: Wifi, animate: false };

  }, [connected, activePort, isReceiving, tempMessage, reconnectingPort, t]);

  useEffect(() => { showTimestampRef.current = showTimestamp; }, [showTimestamp]);
  useEffect(() => { viewModeRef.current = viewMode; }, [viewMode]);
  useEffect(() => { localEchoRef.current = localEcho; }, [localEcho]);
  // A trigger asked to stop following new output; the scroll button resumes it.
  useEffect(() => {
    if (!scrollPauseRequest) return;
    isUserAtBottomRef.current = false;
    setShowScrollBtn(true);
  }, [scrollPauseRequest]);

  const getTimeBadge = () => `\x1b[2m[${formatTimeBadge(new Date())}]\x1b[0m `;

  useEffect(() => {
    const tail = presentation.current.finish(showTimestampRef.current, getTimeBadge);
    const term = xtermRef.current;
    if (tail) term?.write(tail);
    // Mark link loss and reconnection in the history; a user disconnect has no error.
    const previous = linkRef.current;
    const reconnecting = reconnectingPort !== null;
    const { serialError, activePort: port } = useSettingsStore.getState();
    linkRef.current = { connected, reconnecting, noted: previous.noted };
    if (!term) return;
    const note = (text: string) => {
      const start = term.buffer?.active && term.buffer.active.cursorX > 0 ? '\r\n' : '';
      term.write(`${start}\x1b[33m— ${text} —\x1b[0m\r\n`);
    };
    if (previous.connected && !connected && serialError) {
      note(`${t('terminal_link_lost')}: ${serialError}`);
      linkRef.current.noted = serialError;
    } else if (connected && previous.reconnecting) {
      note(t('terminal_reconnected').replace('{port}', port ?? ''));
    } else if (previous.reconnecting && !reconnecting && !connected && serialError && serialError !== previous.noted) {
      // Gave up (a cancel keeps the loss message already shown).
      note(serialError);
    }
  }, [serialSessionId, connected, reconnectingPort]);
  
  const checkPosition = (term: Terminal) => { 
      const isAtBottom = term.buffer.active.viewportY >= term.buffer.active.baseY;
      isUserAtBottomRef.current = isAtBottom;
      setShowScrollBtn(!isAtBottom);
  };

  const scrollToBottomSmooth = () => { 
      if (!xtermRef.current) return;
      xtermRef.current.scrollToBottom();
      setShowScrollBtn(false);
      isUserAtBottomRef.current = true;
  }; 

  const copySelection = async (term: Terminal) => { 
      const selection = term.getSelection();
      if (selection) {
          try {
            await navigator.clipboard.writeText(selection);
            if (xtermRef.current !== term) return;
            setCopyFeedback(true);
            clearTimeout(copyTimeout.current);
            copyTimeout.current = setTimeout(() => setCopyFeedback(false), 2000);
          } catch (error) { toast.error(`${t('copy_error')} ${error}`); }
      }
  };

  const applyFontSize = (size: number) => {
      const term = xtermRef.current;
      if (!term) return;
      const newSize = clampTerminalFont(size);
      term.options.fontSize = newSize;
      fitAddonRef.current?.fit();
      useSettingsStore.getState().setTerminalFontSize(newSize);
      setZoomFeedback({ visible: true, size: newSize });
      if (zoomTimeoutRef.current) clearTimeout(zoomTimeoutRef.current);
      zoomTimeoutRef.current = setTimeout(() => setZoomFeedback(prev => ({ ...prev, visible: false })), 1500);
  };

  const handleWheel = (e: WheelEvent) => { 
      const term = xtermRef.current;
      if (!term) return;

      if (e.ctrlKey) {
          e.preventDefault();
          const current = term.options.fontSize || DISPLAY_DEFAULTS.terminalFontSize;
          applyFontSize(e.deltaY < 0 ? current + 1 : current - 1);
      } else {
          requestAnimationFrame(() => { if (xtermRef.current === term) checkPosition(term); });
      }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (xtermRef.current && xtermRef.current.getSelection().length > 0) {
        e.preventDefault();
        copySelection(xtermRef.current);
    }
  };

  useEffect(() => {
    if (!terminalRef.current) return;

    const initialSettings = useSettingsStore.getState();
    const initialContrast = initialSettings.highContrast ?? initialSettings.systemPrefersContrast;
    const term = new Terminal({
      cursorInactiveStyle: 'none',
      cursorStyle: 'underline',
      fontSize: clampTerminalFont(useSettingsStore.getState().terminalFontSize),
      fontFamily: '"JetBrains Mono", "Fira Code", monospace',
      theme: terminalTheme(useSettingsStore.getState().theme, initialContrast),
      minimumContrastRatio: initialContrast ? 7 : 4.5,
      convertEol: true, 
      scrollback: SCROLLBACK_LINES,
      disableStdin: true,
      // Required by the search addon's match decorations.
      allowProposedApi: true,
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    const searchAddon = new SearchAddon({ highlightLimit: 1000 });
    term.loadAddon(searchAddon);
    term.open(terminalRef.current);
    setSearchTarget({ term, addon: searchAddon });
    const highlighter = new TerminalHighlighter(term);
    highlighterRef.current = highlighter;
    // Column changes re-wrap lines, so every retained line is painted again.
    term.onResize(() => highlighter.repaint());
    term.textarea?.setAttribute('aria-readonly', 'true');
    xtermRef.current = term;
    fitAddonRef.current = fitAddon;
    
    const initialFit = setTimeout(() => { if (xtermRef.current === term) fitAddon.fit(); }, 100);

    const resizeObserver = new ResizeObserver(() => {
      if (fitAddonRef.current) {
        try {
          fitAddonRef.current.fit();
        } catch (e) { /* ignore */ }
      }
    });
    resizeObserver.observe(terminalRef.current);

    const termElement = terminalRef.current;
    termElement.addEventListener('wheel', handleWheel, { passive: false });
    term.onScroll(() => checkPosition(term));
    term.onLineFeed(() => {
      const buffer = term.buffer.active;
      if (buffer.length < term.rows + SCROLLBACK_LINES) return;
      trimmedRef.current++;
      if (trimmedFrame.current === undefined) trimmedFrame.current = requestAnimationFrame(() => {
        trimmedFrame.current = undefined;
        if (xtermRef.current === term) setTrimmedLines(trimmedRef.current);
      });
    });

    let lineSelection: ReturnType<typeof extendTerminalSelection> | undefined;
    const focusOutput = (event: MouseEvent) => {
      if (event.button !== 0) return;
      lineSelection = undefined;
      term.focus();
    };
    termElement.addEventListener('click', focusOutput);

    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown' || event.isComposing) return true;
      if (event.key === 'Tab') return false;
      if (event.key === 'Escape' && term.hasSelection()) {
        event.preventDefault();
        lineSelection = undefined;
        term.clearSelection();
        return false;
      }
      if (!event.ctrlKey || event.altKey || event.metaKey) return true;

      switch (event.key.toLowerCase()) {
        case 'f':
          // xterm stops propagation of keys it handles, so the container never sees Ctrl+F.
          if (event.shiftKey) return true;
          event.preventDefault();
          openSearchRef.current();
          return false;
        case '=':
        case '+':
        case '-':
        case '0': {
          event.preventDefault();
          const current = term.options.fontSize || DISPLAY_DEFAULTS.terminalFontSize;
          applyFontSize(event.key === '0' ? DISPLAY_DEFAULTS.terminalFontSize : event.key === '-' ? current - 1 : current + 1);
          return false;
        }
        case 'a': {
          event.preventDefault();
          term.selectAll();
          const selected = term.getSelectionPosition();
          lineSelection = selected ? { anchor: selected.start.y, active: selected.end.y } : undefined;
          return false;
        }
        case 'c':
          if (!event.shiftKey && !term.hasSelection()) return true;
          event.preventDefault();
          void copySelection(term);
          return false;
        case 'arrowup':
        case 'arrowdown': {
          event.preventDefault();
          const buffer = term.buffer.active;
          const cursorLine = buffer.baseY + buffer.cursorY;
          const lastTextLine = cursorLine > 0 && !buffer.getLine(cursorLine)?.translateToString(true)
            ? cursorLine - 1 : cursorLine;
          const selected = term.getSelectionPosition();
          const current = selected && {
            first: selected.start.y,
            last: selected.end.x === 0 && selected.end.y > selected.start.y ? selected.end.y - 1 : selected.end.y,
          };
          const bottom = buffer.viewportY + term.rows - 1;
          const { anchor, active } = lineSelection = extendTerminalSelection(
            event.key === 'ArrowUp' ? -1 : 1,
            { first: buffer.viewportY, last: bottom },
            Math.max(lastTextLine, current?.last ?? 0), current, lineSelection,
          );
          term.selectLines(Math.min(anchor, active), Math.max(anchor, active));
          if (active < buffer.viewportY) term.scrollToLine(active);
          if (active > bottom) term.scrollToLine(active - term.rows + 1);
          return false;
        }
        default:
          return true;
      }
    });

    const writePresented = (text: string) => {
      const follow = isUserAtBottomRef.current && !term.hasSelection();
      term.write(text, () => {
        if (xtermRef.current === term && follow && isUserAtBottomRef.current && !term.hasSelection()) term.scrollToBottom();
        if (highlightTimer.current === undefined) {
          highlightTimer.current = setTimeout(() => { highlightTimer.current = undefined; highlighter.paintNew(); }, 100);
        }
        // Search/filter re-read the buffer at most every 250 ms while open.
        if (searchOpenRef.current && dataTimer.current === undefined) {
          dataTimer.current = setTimeout(() => { dataTimer.current = undefined; setDataVersion(value => value + 1); }, 250);
        }
      });
    };
    const unlistenRx = listenSafely<{ payload: number[] }>(receive => listen<number[]>("serial-data", receive), event => {
      setIsReceiving(true);
      setTempMessage(null);
      clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => setIsReceiving(false), 150);
      writePresented(presentation.current.receive(new Uint8Array(event.payload), viewModeRef.current, showTimestampRef.current, getTimeBadge));
    });
    const unlistenTx = listenSafely<{ payload: number[] }>(receive => listen<number[]>("serial-sent", receive), event => {
      if (localEchoRef.current) writePresented(presentation.current.echo(new Uint8Array(event.payload), viewModeRef.current));
    });

    window.addEventListener("terminal:clear", handleClear);
    const handleResize = () => fitAddon.fit();
    window.addEventListener("resize", handleResize);

    return () => {
      termElement.removeEventListener('wheel', handleWheel);
      termElement.removeEventListener('click', focusOutput);
      window.removeEventListener("terminal:clear", handleClear);
      window.removeEventListener("resize", handleResize);
      unlistenRx(); unlistenTx();
      resizeObserver.disconnect();
      clearTimeout(initialFit); clearTimeout(timeoutRef.current);
      clearTimeout(zoomTimeoutRef.current); clearTimeout(copyTimeout.current); clearTimeout(dataTimer.current);
      clearTimeout(highlightTimer.current);
      highlighter.dispose();
      if (highlighterRef.current === highlighter) highlighterRef.current = null;
      setSearchTarget(null);
      if (trimmedFrame.current !== undefined) cancelAnimationFrame(trimmedFrame.current);
      if (xtermRef.current === term) { xtermRef.current = null; fitAddonRef.current = null; }
      term.dispose();
    };
  }, []);

  const openSearch = () => { searchOpenRef.current = true; setSearchOpen(true); setDataVersion(value => value + 1); };
  openSearchRef.current = openSearch;
  const closeSearch = () => { searchOpenRef.current = false; setSearchOpen(false); xtermRef.current?.focus(); };

  const outputLabel = t('terminal_output');
  useEffect(() => {
    xtermRef.current?.textarea?.setAttribute('aria-label', outputLabel);
  }, [outputLabel]);

  return (
    <div 
        onKeyDown={event => {
          // Ctrl+F opens the terminal search instead of the WebView's find.
          if (event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'f') {
            event.preventDefault();
            openSearch();
          }
        }}
        className="flex-1 bg-white dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800 overflow-hidden relative flex flex-col group transition-colors duration-300"
    >
      
      <div className="min-h-9 shrink-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-slate-200 bg-slate-50/90 px-3 py-1 select-none backdrop-blur-sm z-10 transition-colors dark:border-slate-800 dark:bg-slate-900/80">
        <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
            <TerminalIcon size={14} />
            <span className="text-xs font-bold tracking-wide">{t('terminal_header')}</span>
            <HelpButton topic={outputLabel} text={[
              { label: 'Ctrl+F', text: t('terminal_search_help'), inline: true },
              { label: 'Ctrl+A', text: t('terminal_select_all'), inline: true },
              { label: 'Ctrl+↑ / Ctrl+↓', text: t('terminal_select_lines'), inline: true },
              { text: t('terminal_select_mouse') },
              { text: t('terminal_copy_selection') },
              { text: t('terminal_zoom_help') },
            ]} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {triggerFires > 0 && (
            <span className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300"
              title={t("trigger_session_count")} aria-label={`${t("trigger_session_count")}: ${triggerFires}`}>
              <Zap size={12} aria-hidden="true" />{triggerFires}
            </span>
          )}
          <SerialRecordButton />
          <button type="button" aria-pressed={searchOpen} aria-label={t("terminal_search")} title={`${t("terminal_search")} (Ctrl+F)`}
            onClick={() => searchOpen ? closeSearch() : openSearch()}
            className="flex items-center gap-1 rounded px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 aria-pressed:bg-slate-200 dark:aria-pressed:bg-slate-800">
            <Search size={12} aria-hidden="true" /> {t("terminal_search_button")}
          </button>
          <button type="button" aria-pressed={showAnalyzer} onClick={() => setShowAnalyzer(value => !value)}
            className="rounded px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800">
            {t("serial_analyzer")}
          </button>
          <button type="button" aria-pressed={showChecksum} onClick={() => setShowChecksum(value => !value)}
            className="rounded px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 aria-pressed:bg-slate-200 dark:aria-pressed:bg-slate-800">
            {t("checksum_button")}
          </button>
          <button type="button" aria-pressed={showFrames} onClick={() => setShowFrames(value => !value)}
            className="rounded px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 aria-pressed:bg-slate-200 dark:aria-pressed:bg-slate-800">
            {t("frames_button")}
          </button>
          {copyFeedback && <div role="status" className="flex items-center gap-1 text-xs font-bold text-emerald-600 dark:text-emerald-400 animate-in fade-in slide-in-from-bottom-2">
            <Check size={12} />
            <span>{t('copied')}</span>
          </div>}

          <StatusPill
            onOpen={!isSidebarOpen ? () => setSidebarOpen(true) : undefined}
            openLabel={t('status_open_sidebar')}
            className={`
              flex items-center gap-2 px-2 py-0.5 rounded-full border border-transparent transition-all duration-300
              ${currentStatus.animate ? "bg-emerald-500/10 border-emerald-500/20" : ""}
              ${!isSidebarOpen ? "cursor-pointer hover:bg-slate-200 dark:hover:bg-white/10 active:scale-95 select-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500" : ""}
            `}
          >
            <span role="status" className={`text-xs font-bold tracking-wide uppercase transition-colors duration-300 ${currentStatus.color}`}>
              {currentStatus.text}
            </span>
            
            <div className={`${currentStatus.color}`} aria-hidden="true">
              <currentStatus.icon size={14} className={currentStatus.animate ? "motion-safe:animate-pulse" : ""} />
            </div>

            {/* Opcional: Uma bolinha piscando para indicar que tem uma ação pendente quando fechado */}
            {!isSidebarOpen && (
               <span className="flex h-1.5 w-1.5 relative ml-1">
                 <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                 <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-blue-500"></span>
               </span>
            )}
          </StatusPill>
        </div>
      </div>
      {searchOpen && searchTarget && (
        <TerminalSearch term={searchTarget.term} addon={searchTarget.addon} hex={viewMode === 'HEX'} dark={theme === 'dark'}
          dataVersion={dataVersion} onClose={closeSearch}
          filterHost={content => outputHost ? createPortal(content, outputHost) : null} />
      )}
      {trimmedLines > 0 && (
        <div role="status" className="shrink-0 border-b border-amber-200 bg-amber-50 px-3 py-1 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          {t('scrollback_trimmed').replace('{limit}', SCROLLBACK_LINES.toLocaleString()).replace('{n}', trimmedLines.toLocaleString())}
        </div>
      )}

      <div
        ref={setOutputHost}
        className="flex-1 relative p-1 pl-3 cursor-text" 
        onContextMenu={handleContextMenu}
      >
        <div
          ref={terminalRef}
          className="absolute inset-2 w-[calc(100%-16px)] h-[calc(100%-16px)] z-0" />
         
        <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-white/90 dark:bg-slate-800/90 text-slate-800 dark:text-white px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 shadow-2xl backdrop-blur flex items-center gap-2 pointer-events-none transition-all duration-300 z-50 ${zoomFeedback.visible ? 'opacity-100 scale-100' : 'opacity-0 scale-90'}`}>
          <ZoomIn size={18} className="text-blue-500" />
          <span className="text-sm font-bold font-mono">{zoomFeedback.size}px</span>
        </div>
        <div className={`absolute bottom-6 right-8 transition-all duration-300 transform z-50 ${showScrollBtn ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4 pointer-events-none'}`}>
        <button 
            type="button"
            aria-label={t('terminal_scroll_end')}
            tabIndex={showScrollBtn ? 0 : -1}
            onClick={scrollToBottomSmooth} 
            className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 p-3 rounded-full shadow-lg shadow-black/20 flex items-center justify-center transition-transform hover:scale-105 active:scale-95 cursor-pointer pointer-events-auto"
        >
            <ArrowDown size={20} strokeWidth={2.5} />
        </button>
        </div>
      </div>
      {showAnalyzer && <SerialAnalyzer key={serialSessionId} />}
      {/* Chaves distintas: irmãos com a mesma chave confundem a reconciliação do React. */}
      {showFrames && <FramePanel key={`frames-${serialSessionId}`} />}
      {showChecksum && <ChecksumPanel getSelection={() => xtermRef.current?.getSelection() ?? ""} />}
    </div>
  );
}
