import { useShallow } from "zustand/react/shallow";
import { useState, useEffect, useId, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  RefreshCw,
  Usb,
  HelpCircle,
  Loader2,
  Unplug,
  SlidersHorizontal,
  Clock,
  Gauge,
  ChevronDown,
  Bluetooth,
  Cpu,
} from "lucide-react";
import { useSettingsStore } from "../../stores/settingsStore";
import { useLanguage } from "../../hooks/useLanguage";
import { connectionAction } from "../../lib/serialActions";
import { listenSafely } from "../../lib/serialPresentation";
import toast from "react-hot-toast";
import { SerialPortInfo as SerialPort, serialPortPresentation, splitVirtualPorts, type VirtualPortEnd } from "../../lib/serialPorts";
import { hasUsbVendorId, loadUsbIdCatalog, type UsbIdCatalog } from "../../lib/usbIds";
import { Tooltip } from "../ui/Tooltip";
import { HelpButton } from "../ui/HelpButton";

const BAUD_RATES = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 74880, 115200, 230400, 250000, 460800, 500000, 921600, 1000000, 2000000];
const BAUD_MIN = 50;
const BAUD_MAX = 4_000_000;
const CUSTOM_BAUD = "custom";
function validBaud(value: number): boolean {
  return Number.isInteger(value) && value >= BAUD_MIN && value <= BAUD_MAX;
}
const REFRESH_FEEDBACK_MS = 650;

function portIcon(type: string) {
  if (type === "USB")       return <Usb size={18} />;
  if (type === "Bluetooth") return <Bluetooth size={18} />;
  if (type === "Native")    return <Cpu size={18} />;
  return <HelpCircle size={18} />;
}

function PortButton({ port, activePort, onConnect, t, disabled, usbCatalog, virtualLabel }: {
  disabled?: boolean;
  /** Descrição de uma ponta de par virtual confirmada pelo ID do dispositivo. */
  virtualLabel?: string;
  port: SerialPort;
  activePort: string | null;
  onConnect: (name: string) => void;
  t: (key: any) => string;
  usbCatalog?: UsbIdCatalog;
}) {
  const isActive = activePort === port.port_name;
  const base = serialPortPresentation(port, t, usbCatalog);
  const presentation = virtualLabel
    ? { ...base, label: t("virtual_pairs"), description: virtualLabel }
    : base;

  return (
    <Tooltip side="right" text={[
      { label: presentation.label, tone: "info" },
      ...presentation.tooltipDetails.map(row => ({ ...row, inline: true })),
    ]}>
      <button
        onClick={() => onConnect(port.port_name)}
        disabled={isActive || disabled}
        className={`w-full text-left p-2 rounded-md group transition-all flex items-center gap-3 border mb-1
          ${isActive
            ? "bg-emerald-50 border-emerald-200 dark:bg-green-500/10 dark:border-green-500/50"
            : "border-transparent hover:bg-slate-100 dark:hover:bg-slate-800"
          }`}
      >
        <div className={`p-2 rounded shrink-0 transition-colors
          ${isActive
            ? "text-emerald-600 dark:text-green-400"
            : "bg-slate-100 dark:bg-slate-800 text-slate-500 group-hover:text-slate-700 dark:group-hover:text-slate-300"
          }`}
        >
          {portIcon(port.port_type)}
        </div>

        <div className="overflow-hidden flex-1 min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className={`font-mono text-sm font-bold truncate ${isActive ? "text-emerald-700 dark:text-green-400" : "text-slate-700 dark:text-slate-200"}`}>
              {port.port_name}
            </span>
            {isActive && (
              <span className="text-xs text-emerald-700 dark:text-green-400 font-medium">
                ● {t("connected_status")}
              </span>
            )}
          </div>

          {(!isActive || port.port_type === "USB") && (
            <div className="text-xs text-slate-600 dark:text-slate-400 truncate">{presentation.description}</div>
          )}
        </div>
      </button>
    </Tooltip>
  );
}

export function Sidebar() {
  const { t } = useLanguage();
  const controlsId = useId();

  const [ports, setPorts] = useState<SerialPort[]>([]);
  const [virtualEnds, setVirtualEnds] = useState<VirtualPortEnd[]>([]);
  const [showVirtualPorts, setShowVirtualPorts] = useState(true);
  // Pares com0com são consultados a cada nova lista; a última resposta vence.
  // Falha na consulta (WMI, outro sistema) deixa as portas em "outros".
  useEffect(() => {
    let current = true;
    invoke<VirtualPortEnd[]>("virtual_serial_ports")
      .then(ends => { if (current) setVirtualEnds(ends); })
      .catch(() => { if (current) setVirtualEnds([]); });
    return () => { current = false; };
  }, [ports]);
  const [usbCatalog, setUsbCatalog] = useState<UsbIdCatalog>();
  const needsUsbCatalog = ports.some(port => port.port_type === "USB" && hasUsbVendorId(port.vid));
  useEffect(() => {
    if (!needsUsbCatalog) return;
    let current = true;
    loadUsbIdCatalog().then(catalog => {
      if (current) setUsbCatalog(catalog);
    }).catch(() => {
      // Descriptors and the built-in matches remain usable if the asset fails to load.
    });
    return () => { current = false; };
  }, [needsUsbCatalog]);
  const [scanning, setScanning] = useState(false);
  const [refreshFeedback, setRefreshFeedback] = useState(false);
  const refreshTimer = useRef<number>();
  const parameters = useSettingsStore(state => state.serialParameters);
  const serialOperationPending = useSettingsStore(state => state.serialOperationPending);
  const serialDisconnectPending = useSettingsStore(state => state.serialDisconnectPending);
  const { baud: selectedBaud, data: dataBits, stop: stopBits, parity, flow: flowControl } = parameters;
  const mounted = useRef(true);
  const scanVersion = useRef(0);

  const [advancedMode, setAdvancedMode] = useState(false);
  const [showOtherPorts, setShowOtherPorts] = useState(false);
  const [customBaudOpen, setCustomBaudOpen] = useState(false);
  const [customBaud, setCustomBaud] = useState("");

  const {
    viewMode,
    setViewMode,
    showTimestamp,
    toggleTimestamp,
    activePort,
  } = useSettingsStore(
    useShallow((state) => ({
      viewMode: state.viewMode,
      setViewMode: state.setViewMode,
      showTimestamp: state.showTimestamp,
      toggleTimestamp: state.toggleTimestamp,
      activePort: state.activePort,
    })),
  );

  const scanPorts = async () => {
    const version = ++scanVersion.current;
    setScanning(true);
    try {
      const result = await invoke<SerialPort[]>("list_ports");
      if (mounted.current && version === scanVersion.current) setPorts(result);
    } catch (error) {
      if (mounted.current && version === scanVersion.current) toast.error(`${t('port_scan_error')} ${error}`);
    } finally {
      if (mounted.current && version === scanVersion.current) setScanning(false);
    }
  };

  const refreshPorts = () => {
    // Keep feedback visible for a full turn without holding the port scan open.
    setRefreshFeedback(true);
    window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => setRefreshFeedback(false), REFRESH_FEEDBACK_MS);
    void scanPorts();
  };

  useEffect(() => {
    mounted.current = true;
    void scanPorts();
    const stop = listenSafely(receive => listen("ports-changed", receive), () => { void scanPorts(); });
    return () => {
      mounted.current = false;
      scanVersion.current++;
      window.clearTimeout(refreshTimer.current);
      stop();
    };
  }, []);

  const open = (portName: string, config: typeof parameters) => invoke("open_port", {
    portName, baudRate: config.baud, dataBits: config.data, stopBits: config.stop,
    parity: config.parity, flowControl: config.flow,
  });
  const handleConnect = async (portName: string) => {
    try {
      await connectionAction(() => open(portName, useSettingsStore.getState().serialParameters),
        value => useSettingsStore.setState({ serialOperationPending: value }));
    } catch (error) { toast.error(`${t('serial_connect_error').replace('{port}', portName)} ${error}`); }
  };
  const handleDisconnect = async () => {
    try {
      await connectionAction(() => invoke("close_port"), value => {
        useSettingsStore.setState({ serialOperationPending: value, serialDisconnectPending: value });
      });
    } catch (error) { toast.error(`${t('serial_disconnect_error')} ${error}`); }
  };
  const updateConnection = async (overrides: Partial<typeof parameters>) => {
    try {
      await connectionAction(async () => {
        const state = useSettingsStore.getState();
        const next = { ...state.serialParameters, ...overrides };
        if (state.activePort) await open(state.activePort, next);
        useSettingsStore.setState({ serialParameters: next });
      }, value => useSettingsStore.setState({ serialOperationPending: value }));
    } catch (error) { toast.error(`${t('serial_config_error')} ${error}`); }
  };
  const handleBaudChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    if (event.target.value === CUSTOM_BAUD) { setCustomBaud(String(selectedBaud)); setCustomBaudOpen(true); return; }
    setCustomBaudOpen(false);
    void updateConnection({ baud: Number(event.target.value) });
  };
  const customBaudValue = Number(customBaud);
  const customBaudValid = customBaud.trim() !== "" && validBaud(customBaudValue);
  const applyCustomBaud = () => {
    if (!customBaudValid) return;
    setCustomBaudOpen(false);
    void updateConnection({ baud: customBaudValue });
  };
  const baudOptions = BAUD_RATES.includes(selectedBaud) ? BAUD_RATES : [...BAUD_RATES, selectedBaud].sort((a, b) => a - b);

  const inputClass =
    "w-full bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs rounded-md pl-2 pr-2 py-1 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/20 transition-colors";
  const labelClass =
    "text-xs text-slate-600 dark:text-slate-400 font-bold tracking-wide";
  const showRefreshFeedback = scanning || refreshFeedback;
  const { virtual: virtualPorts, others: virtualSplitRest } = splitVirtualPorts(ports, virtualEnds);
  const otherPorts = virtualSplitRest.filter(p => p.port_type !== "USB");

  return (
    <aside className="w-full h-full bg-white dark:bg-slate-900 flex flex-col overflow-hidden">
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 shrink-0">
        <div className="flex justify-between items-center mb-3">
          <span className="font-bold text-slate-700 dark:text-slate-200 tracking-wide text-sm">
            {t("serial")}
          </span>

          <div className="flex gap-1">
            <Tooltip text={t(advancedMode ? "hide_advanced" : "show_advanced")} side="bottom">
              <button
                onClick={() => setAdvancedMode(!advancedMode)}
                aria-label={t(advancedMode ? "hide_advanced" : "show_advanced")}
                aria-expanded={advancedMode}
                aria-controls={`${controlsId}-advanced`}
                className={`p-1.5 rounded transition-colors ${advancedMode ? "text-blue-600 dark:text-blue-400 bg-blue-100 dark:bg-blue-500/10" : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800"}`}
              >
                <SlidersHorizontal size={16} />
              </button>
            </Tooltip>

            <Tooltip text={t("refresh_list")} side="bottom">
              <button
                onClick={refreshPorts}
                disabled={scanning}
                aria-busy={scanning}
                aria-label={t("refresh_list")}
                className={`p-1.5 rounded transition-colors flex items-center justify-center ${showRefreshFeedback ? "text-blue-600 dark:text-blue-400 bg-blue-100 dark:bg-blue-500/10" : "text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800"}`}
              >
                <RefreshCw
                  size={16}
                  className={showRefreshFeedback ? "motion-safe:animate-spin-smooth" : ""}
                />
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="space-y-1 mb-2 group">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-1">
              <label htmlFor={`${controlsId}-baud`} className={labelClass}>{t("baud_rate")}</label>
              <HelpButton topic={t("baud_rate")} text={[
                { text: t("help_baud_rate") },
                { label: t("help_open_port"), text: t("help_change_baud"), tone: "warning" },
              ]} />
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              {t("bits_per_sec")}
            </span>
          </div>

          <div className="relative">
            <div className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 group-hover:text-blue-500 transition-colors pointer-events-none">
              <Gauge size={14} />
            </div>
            <select id={`${controlsId}-baud`} disabled={serialOperationPending}
              value={customBaudOpen ? CUSTOM_BAUD : selectedBaud}
              onChange={handleBaudChange}
              className={`${inputClass} pl-9 pr-8 py-2 font-mono cursor-pointer hover:border-slate-400 dark:hover:border-slate-600 appearance-none`}
            >
              {baudOptions.map((rate) => (
                <option key={rate} value={rate}>
                  {rate}
                </option>
              ))}
              <option value={CUSTOM_BAUD}>{t("baud_custom")}</option>
            </select>
            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none group-focus-within:text-blue-500">
              <ChevronDown size={14} strokeWidth={2.5} />
            </div>
          </div>
          {customBaudOpen && (
            <form className="flex items-start gap-2 pt-1" onSubmit={event => { event.preventDefault(); applyCustomBaud(); }}>
              <div className="flex-1 min-w-0">
                <label htmlFor={`${controlsId}-baud-custom`} className="sr-only">{t("baud_custom_label")}</label>
                <input id={`${controlsId}-baud-custom`} type="number" inputMode="numeric" min={BAUD_MIN} max={BAUD_MAX} step={1}
                  autoFocus value={customBaud} onChange={event => setCustomBaud(event.target.value)}
                  onKeyDown={event => { if (event.key === "Escape") setCustomBaudOpen(false); }}
                  aria-invalid={customBaud.trim() !== "" && !customBaudValid}
                  aria-describedby={`${controlsId}-baud-custom-error`}
                  placeholder={t("baud_custom_label")}
                  className={`${inputClass} py-1.5 font-mono`} />
                {customBaud.trim() !== "" && !customBaudValid && (
                  <p id={`${controlsId}-baud-custom-error`} className="mt-1 text-xs text-red-600 dark:text-red-400">{t("baud_invalid")}</p>
                )}
              </div>
              <button type="submit" disabled={!customBaudValid || serialOperationPending}
                className="rounded-md bg-blue-600 px-2 py-1.5 text-xs font-bold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-slate-300 dark:disabled:bg-slate-700">
                {t("baud_apply")}
              </button>
            </form>
          )}
        </div>

        <div
          id={`${controlsId}-advanced`}
          className="serial-disclosure"
          data-expanded={advancedMode}
          {...(!advancedMode && { inert: "" })}
        >
          <div className="overflow-hidden">
            <div className="pt-3 mt-3 border-t border-slate-200 dark:border-slate-800/50 space-y-3">
              <div className="space-y-1">
                <span id={`${controlsId}-visualization`} className={labelClass}>{t("visualization")}</span>
                <div className="flex flex-col gap-2">
                  <div role="group" aria-labelledby={`${controlsId}-visualization`} className="flex bg-slate-100 dark:bg-slate-950 rounded p-0.5 border border-slate-300 dark:border-slate-700">
                    <button
                      type="button"
                      aria-pressed={viewMode === "ASCII"}
                      onClick={() => setViewMode("ASCII")}
                      className={`flex-1 text-xs font-bold py-1 rounded transition-colors ${viewMode === "ASCII" ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm" : "text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"}`}
                    >
                      ASCII
                    </button>
                    <button
                      type="button"
                      aria-pressed={viewMode === "HEX"}
                      onClick={() => setViewMode("HEX")}
                      className={`flex-1 text-xs font-bold py-1 rounded transition-colors ${viewMode === "HEX" ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm" : "text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"}`}
                    >
                      HEX
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-pressed={showTimestamp}
                    onClick={toggleTimestamp}
                    className={`flex items-center justify-center gap-2 py-1.5 rounded border transition-all text-xs font-bold 
                                ${
                                  showTimestamp
                                    ? "bg-yellow-50 border-yellow-200 text-yellow-600 dark:bg-yellow-500/10 dark:border-yellow-500/50 dark:text-yellow-500"
                                    : "bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-900"
                                }`}
                  >
                    <Clock size={14} />{" "}
                    {showTimestamp ? t("time_on") : t("show_time")}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label htmlFor={`${controlsId}-data`} className={labelClass}>{t("data_bits")}</label>
                  <select id={`${controlsId}-data`} disabled={serialOperationPending}
                    value={dataBits}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      updateConnection({ data: val });
                    }}
                    className={inputClass}
                  >
                    <option value="8">8</option>
                    <option value="7">7</option>
                    <option value="6">6</option>
                    <option value="5">5</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor={`${controlsId}-stop`} className={labelClass}>{t("stop_bits")}</label>
                  <select id={`${controlsId}-stop`} disabled={serialOperationPending}
                    value={stopBits}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      updateConnection({ stop: val });
                    }}
                    className={inputClass}
                  >
                    <option value="1">1</option>
                    <option value="2">2</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor={`${controlsId}-parity`} className={labelClass}>{t("parity")}</label>
                  <select id={`${controlsId}-parity`} disabled={serialOperationPending}
                    value={parity}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateConnection({ parity: val });
                    }}
                    className={inputClass}
                  >
                    <option value="None">{t("opt_none")}</option>
                    <option value="Even">{t("opt_even")}</option>
                    <option value="Odd">{t("opt_odd")}</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor={`${controlsId}-flow`} className={labelClass}>{t("flow")}</label>
                  <select id={`${controlsId}-flow`} disabled={serialOperationPending}
                    value={flowControl}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateConnection({ flow: val });
                    }}
                    className={inputClass}
                  >
                    <option value="None">{t("opt_none")}</option>
                    <option value="Hardware">{t("opt_hardware")}</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1 scrollbar-thin scrollbar-thumb-slate-300 dark:scrollbar-thumb-slate-800">
        {ports.length === 0 && (
          <div className="text-center mt-10 text-slate-500 dark:text-slate-400 text-xs">
            {t("no_ports")}
          </div>
        )}

        {/* USB Ports */}
        {ports.filter(p => p.port_type === "USB").length > 0 && (
          <div className="px-2 py-1 mb-2 text-xs text-slate-500 dark:text-slate-400 uppercase tracking-widest border-b border-slate-200 dark:border-slate-800/50">
            {t("devices")}
          </div>
        )}

        {ports.filter(p => p.port_type === "USB").map((port) => (
          <PortButton
            key={port.port_name}
            port={port}
            activePort={activePort} disabled={serialOperationPending}
            onConnect={handleConnect}
            t={t}
            usbCatalog={usbCatalog}
          />
        ))}

        {/* Virtual pairs: only ports whose device ID identifies a com0com end */}
        {virtualPorts.length > 0 && (
          <div className="mt-2">
            <button
              onClick={() => setShowVirtualPorts(v => !v)}
              aria-expanded={showVirtualPorts}
              aria-controls={`${controlsId}-virtual-ports`}
              className="w-full flex items-center justify-between px-2 py-1 text-xs text-slate-500 dark:text-slate-400 uppercase tracking-widest border-b border-slate-200 dark:border-slate-800/50 hover:text-slate-600 dark:hover:text-slate-300 transition-colors"
            >
              <span>{t("virtual_pairs")}</span>
              <div className="flex items-center gap-1">
                <span className="bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-400 rounded-full px-1.5 py-0.5 text-xs font-bold">
                  {virtualPorts.length}
                </span>
                <ChevronDown
                  size={12}
                  className={`transition-transform duration-200 ${showVirtualPorts ? "rotate-180" : ""}`}
                />
              </div>
            </button>

            <div id={`${controlsId}-virtual-ports`} className="serial-disclosure" data-expanded={showVirtualPorts}
              {...(!showVirtualPorts && { inert: "" })}>
              <div className="overflow-hidden">
                <div className="pt-1 space-y-1">
                  {virtualPorts.map(entry => (
                    <PortButton
                      key={entry.port.port_name}
                      port={entry.port}
                      activePort={activePort} disabled={serialOperationPending}
                      onConnect={handleConnect}
                      t={t}
                      virtualLabel={t("virtual_port_desc").replace("{pair}", String(entry.pair)).replace("{end}", entry.end).replace("{peer}", entry.peer ?? "?")}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Other Ports (Native / Unknown / Bluetooth; legacy labels preserved) */}
        {otherPorts.length > 0 && (
          <div className="mt-2">
            <button
              onClick={() => setShowOtherPorts(v => !v)}
              aria-expanded={showOtherPorts}
              aria-controls={`${controlsId}-other-ports`}
              className="w-full flex items-center justify-between px-2 py-1 text-xs text-slate-500 dark:text-slate-400 uppercase tracking-widest border-b border-slate-200 dark:border-slate-800/50 hover:text-slate-600 dark:hover:text-slate-300 transition-colors"
            >
              <span>{t("other_devices")}</span>
              <div className="flex items-center gap-1">
                <span className="bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-400 rounded-full px-1.5 py-0.5 text-xs font-bold">
                  {otherPorts.length}
                </span>
                <ChevronDown
                  size={12}
                  className={`transition-transform duration-200 ${showOtherPorts ? "rotate-180" : ""}`}
                />
              </div>
            </button>

            <div id={`${controlsId}-other-ports`} className="serial-disclosure" data-expanded={showOtherPorts}
              {...(!showOtherPorts && { inert: "" })}>
              <div className="overflow-hidden">
                <div className="pt-1 space-y-1">
                  {otherPorts.map((port) => (
                    <PortButton
                      key={port.port_name}
                      port={port}
                      activePort={activePort} disabled={serialOperationPending}
                      onConnect={handleConnect}
                      t={t}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {activePort && (
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-red-50 dark:bg-red-500/5 shrink-0">
          <button
            onClick={handleDisconnect}
            disabled={serialOperationPending}
            aria-busy={serialDisconnectPending}
            className="w-full py-2 flex items-center justify-center gap-2 bg-red-600 hover:bg-red-500 text-white rounded-md text-sm font-medium transition-colors shadow-sm"
          >
            {serialDisconnectPending
              ? <Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" />
              : <Unplug size={16} aria-hidden="true" />}
            {t(serialDisconnectPending ? "serial_disconnecting" : "disconnect")}
          </button>
        </div>
      )}
    </aside>
  );
}
