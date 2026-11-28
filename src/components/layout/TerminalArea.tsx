import { useShallow } from "zustand/react/shallow";
import { useEffect, useLayoutEffect, useRef, useState, useMemo } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import { 
  ArrowDown, 
  Terminal as TerminalIcon, 
  Check, 
  Eraser, 
  Activity, 
  ZoomIn, 
  Wifi, 
  Unplug 
} from "lucide-react";
import "@xterm/xterm/css/xterm.css";
import { useSettingsStore } from "../../stores/settingsStore";
import { useLanguage } from "../../hooks/useLanguage";
import { SerialPresentation, listenSafely } from "../../lib/serialPresentation";
import toast from "react-hot-toast";
import { SerialAnalyzer } from "../bench/SerialAnalyzer";
import { SerialRecordButton } from "./SerialRecordButton";

interface ZoomFeedback {
  visible: boolean;
  size: number;
}

function terminalTheme(theme: 'dark' | 'light'): ITheme {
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

export function TerminalArea() {
  const { t } = useLanguage();
  const serialSessionId = useSettingsStore(state => state.serialSessionId);
  const terminalRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [showAnalyzer, setShowAnalyzer] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState(false);
  const [zoomFeedback, setZoomFeedback] = useState<ZoomFeedback>({ visible: false, size: 14 });
  const zoomTimeoutRef = useRef<ReturnType<typeof setTimeout>>();

  const { 
    localEcho,
    viewMode,
    showTimestamp,
    activePort, 
    connected,
    theme,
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
    if (term) term.options.theme = terminalTheme(theme);
  }, [theme]);

  const currentStatus = useMemo(() => {
    if (tempMessage) return { text: tempMessage, color: "text-slate-400 dark:text-slate-500", icon: Eraser, animate: false };
    
    if (!connected) return { text: t('disconnected'), color: "text-red-500", icon: Unplug, animate: false };
    
    if (isReceiving) return { text: t('receiving'), color: "text-emerald-500", icon: Activity, animate: true };
    
    const portText = activePort ? `${t('connected_status')}: ${activePort}` : t('connected_status');
    return { text: portText, color: "text-blue-500", icon: Wifi, animate: false };

  }, [connected, activePort, isReceiving, tempMessage, t]);

  const handleRedirectFocus = () => {
    // Só redireciona se o usuário NÃO estiver selecionando texto
    if (xtermRef.current?.hasSelection()) {
      return;
    }
    // Dispara o evento que a CommandBar está ouvindo
    window.dispatchEvent(new Event('terminal:focus-input'));
  };

  useEffect(() => { showTimestampRef.current = showTimestamp; }, [showTimestamp]);
  useEffect(() => { viewModeRef.current = viewMode; }, [viewMode]);
  useEffect(() => { localEchoRef.current = localEcho; }, [localEcho]);

  const getTimeBadge = () => {
    const now = new Date();
    return `\x1b[2m[${now.toLocaleTimeString()}]\x1b[0m `;
  };

  useEffect(() => {
    const tail = presentation.current.finish(showTimestampRef.current, getTimeBadge);
    if (tail) xtermRef.current?.write(tail);
  }, [serialSessionId, connected]);
  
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
            setCopyFeedback(true);
            clearTimeout(copyTimeout.current);
            copyTimeout.current = setTimeout(() => setCopyFeedback(false), 2000);
            term.clearSelection();
          } catch (error) { toast.error(String(error)); }
      }
  };

  const handleWheel = (e: WheelEvent) => { 
      const term = xtermRef.current;
      if (!term) return;

      if (e.ctrlKey) {
          e.preventDefault();
          let newSize = term.options.fontSize || 14;
          if (e.deltaY < 0) newSize += 1;
          else newSize -= 1;
          if (newSize < 8) newSize = 8;
          if (newSize > 32) newSize = 32;

          term.options.fontSize = newSize;
          fitAddonRef.current?.fit();

          setZoomFeedback({ visible: true, size: newSize });
          if (zoomTimeoutRef.current) clearTimeout(zoomTimeoutRef.current);
          zoomTimeoutRef.current = setTimeout(() => setZoomFeedback(prev => ({ ...prev, visible: false })), 1500);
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

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 14,
      fontFamily: '"JetBrains Mono", "Fira Code", monospace',
      theme: terminalTheme(useSettingsStore.getState().theme),
      minimumContrastRatio: 4.5,
      convertEol: true, 
      scrollback: 10000,
      disableStdin: false, 
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(terminalRef.current);
    xtermRef.current = term;
    fitAddonRef.current = fitAddon;
    
    const initialFit = setTimeout(() => { if (xtermRef.current === term) fitAddon.fit(); }, 100);

    term.onKey((e) => {
      // Ignora teclas de controle (como Ctrl+C para copiar)
      const ev = e.domEvent;
      if (!ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        handleRedirectFocus();
      }
    });
    
    const resizeObserver = new ResizeObserver(() => {
      if (fitAddonRef.current) {
        try {
          fitAddonRef.current.fit();
        } catch (e) { /* ignore */ }
      }
    });
  resizeObserver.observe(terminalRef.current);

  xtermRef.current = term;
  fitAddonRef.current = fitAddon;

    const termElement = terminalRef.current;
    termElement.addEventListener('wheel', handleWheel, { passive: false });
    term.onScroll(() => checkPosition(term));
    
    term.attachCustomKeyEventHandler((event) => {
        if (event.type !== 'keydown') return true;
        if (event.ctrlKey && (event.key === 'c' || event.key === 'C')) {
            const hasSelection = term.getSelection().length > 0;
            if (event.shiftKey || hasSelection) {
                copySelection(term);
                return false;
            }
        }
        return true;
    });

    const writePresented = (text: string) => {
      const follow = isUserAtBottomRef.current && !term.hasSelection();
      term.write(text, () => {
        if (xtermRef.current === term && follow && isUserAtBottomRef.current && !term.hasSelection()) term.scrollToBottom();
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
      window.removeEventListener("terminal:clear", handleClear);
      window.removeEventListener("resize", handleResize);
      unlistenRx(); unlistenTx();
      resizeObserver.disconnect();
      clearTimeout(initialFit); clearTimeout(timeoutRef.current);
      clearTimeout(zoomTimeoutRef.current); clearTimeout(copyTimeout.current);
      if (xtermRef.current === term) { xtermRef.current = null; fitAddonRef.current = null; }
      term.dispose();
    };
  }, []);

  return (
    <div 
        className="flex-1 bg-white dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800 overflow-hidden relative flex flex-col group transition-colors duration-300"
        onContextMenu={handleContextMenu}
    >
      
      <div className="min-h-9 shrink-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-slate-200 bg-slate-50/90 px-3 py-1 select-none backdrop-blur-sm z-10 transition-colors dark:border-slate-800 dark:bg-slate-900/80">
        <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
            <TerminalIcon size={14} />
            <span className="text-xs font-bold tracking-wide">{t('terminal_header')}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SerialRecordButton />
          <button type="button" aria-pressed={showAnalyzer} onClick={() => setShowAnalyzer(value => !value)}
            className="rounded px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800">
            {t("serial_analyzer")}
          </button>
          {copyFeedback && <div role="status" className="flex items-center gap-1 text-xs font-bold text-emerald-600 dark:text-emerald-400">
            <Check size={12} />
            <span>{t('copied')}</span>
          </div>}

          <div 
            onClick={() => !isSidebarOpen && setSidebarOpen(true)}
            className={`
              flex items-center gap-2 px-2 py-0.5 rounded-full border border-transparent transition-all duration-300
              ${currentStatus.animate ? "bg-emerald-500/10 border-emerald-500/20" : ""}
              ${!isSidebarOpen ? "cursor-pointer hover:bg-white/10 hover:scale-105 active:scale-95 select-none" : ""}
            `}
          >
            <span className={`text-[10px] font-bold tracking-wide uppercase transition-colors duration-300 ${currentStatus.color}`}>
              {currentStatus.text}
            </span>
            
            <div className={`${currentStatus.color}`}>
              <currentStatus.icon size={14} className={currentStatus.animate ? "animate-pulse" : ""} />
            </div>

            {/* Opcional: Uma bolinha piscando para indicar que tem uma ação pendente quando fechado */}
            {!isSidebarOpen && (
               <span className="flex h-1.5 w-1.5 relative ml-1">
                 <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                 <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-blue-500"></span>
               </span>
            )}
          </div>
        </div>
      </div>

      <div
        className="flex-1 relative p-1 pl-3 cursor-text" 
        onClick={handleRedirectFocus}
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
            onClick={scrollToBottomSmooth} 
            className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 p-3 rounded-full shadow-lg shadow-black/20 flex items-center justify-center transition-transform hover:scale-105 active:scale-95 cursor-pointer pointer-events-auto"
        >
            <ArrowDown size={20} strokeWidth={2.5} />
        </button>
        </div>
      </div>
      {showAnalyzer && <SerialAnalyzer key={serialSessionId} />}
    </div>
  );
}
