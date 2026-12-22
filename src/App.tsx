import { useEffect, useLayoutEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { startThemeSync } from "./lib/theme";
import { Sidebar } from "./components/layout/Sidebar";
import { CollapsibleSidebar } from "./components/layout/CollapsibleSidebar";
import { BridgePage } from "./components/pages/BridgePage";
import { BluetoothPage } from "./components/pages/BluetoothPage";
import { TerminalArea } from "./components/layout/TerminalArea";
import { CommandBar } from "./components/layout/CommandBar";
import { MacroBar } from "./components/layout/MacroBar";
import { ActivityBar } from "./components/layout/ActivityBar";
import { StatusBar } from "./components/layout/StatusBar";
import { SettingsPage } from "./components/pages/SettingsPage";
import { DashboardPage } from "./components/pages/DashboardPage";
import { useSettingsStore } from "./stores/settingsStore";
import { useLanguage } from "./hooks/useLanguage";
import { Toaster } from "react-hot-toast";
import { ChevronRight } from "lucide-react";
import { useDataMonitor } from "./hooks/useDataMonitor";
import { useSerialConnection } from "./hooks/useSerialConnection";
import { useSerialRecording } from "./hooks/useSerialRecording";
import { useMqttSession } from "./hooks/useMqttSession";
import { useSystemStats } from "./hooks/useSystemStats";
import { useSerialTriggers } from "./hooks/useSerialTriggers";
import { MqttPage } from "./components/pages/MqttPage";

function App() {
  const { activityMode, isSidebarOpen, setSidebarOpen } = useSettingsStore(
    useShallow((state) => ({
      activityMode: state.activityMode,
      isSidebarOpen: state.isSidebarOpen,
      setSidebarOpen: state.setSidebarOpen,
    })),
  );
  const { t } = useLanguage();
  useDataMonitor();
  useSerialConnection();
  useSerialTriggers();
  useSerialRecording();
  useMqttSession();
  useSystemStats();

  const [mqttInitialized, setMqttInitialized] = useState(false);

  useEffect(() => {
    if (activityMode === "MQTT" && !mqttInitialized) {
      setMqttInitialized(true);
    }
  }, [activityMode, mqttInitialized]);

  useLayoutEffect(startThemeSync, []);

  const isSerialMode = activityMode === "SERIAL";
  const isSettingsMode = activityMode === "SETTINGS";

  // Bluetooth LE e Spy / Bridge desenham a própria lista lateral; aqui só a do Monitor Serial.
  const showSidebar = isSidebarOpen && isSerialMode;

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white font-sans selection:bg-blue-500/30 transition-colors duration-300">
      
      <div className="flex flex-1 overflow-hidden relative">
        {/* ActivityBar Sempre Visível e Fixa à Esquerda */}
        <div className="z-30 h-full shrink-0">
            <ActivityBar />
        </div>

        {/* === ÁREA DE SETTINGS === */}
        {isSettingsMode && (
           <div className="flex-1 flex overflow-hidden bg-slate-50 dark:bg-slate-950">
              <SettingsPage />
           </div>
        )}

        {/* === WORKSPACE PRINCIPAL (TERMINAL / MQTT / DASHBOARD) === */}
        <div className={`flex-1 flex overflow-hidden relative ${isSettingsMode ? 'hidden' : 'flex'}`}>
            
            <CollapsibleSidebar open={showSidebar}>
              {isSerialMode && <Sidebar />}
            </CollapsibleSidebar>

            {/* Área de Conteúdo (Direita) */}
            <div className="flex-1 flex flex-col h-full overflow-hidden relative min-w-0 bg-slate-50 dark:bg-slate-950">
              <div
                className={`flex-col h-full w-full overflow-hidden ${isSerialMode ? "flex" : "hidden"}`}
                style={{ minWidth: "300px" }}
              >
                <TerminalArea />
                <MacroBar />
                <CommandBar />
              </div>

              {activityMode === "DASHBOARD" && <DashboardPage />}
              
              {mqttInitialized && (
                <div className={`flex-1 flex-col h-full overflow-hidden ${activityMode === "MQTT" ? "flex" : "hidden"}`}>
                   <MqttPage />
                </div>
              )}

              <div className={`h-full min-w-0 flex-1 ${activityMode === "BLUETOOTH" ? "flex" : "hidden"}`}>
                <BluetoothPage showDevices={isSidebarOpen} />
              </div>

              <div className={`h-full min-w-0 flex-1 ${activityMode === "SPY" ? "flex" : "hidden"}`}>
                <BridgePage visible={activityMode === "SPY"} showPorts={isSidebarOpen} />
              </div>
            </div>
        </div>
      </div>

      <StatusBar />

      {/* Botão de Expandir Sidebar ("Gutter Handle") */}
      {!isSidebarOpen && !isSettingsMode && activityMode !== "DASHBOARD" && activityMode !== "MQTT" && (
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          aria-label={t('expand_menu')}
          aria-expanded={false}
          className="absolute left-12 top-1/2 -translate-y-1/2 z-20 
                      flex items-center justify-center
                      w-4 h-12 rounded-r-xl
                      bg-white dark:bg-slate-900 
                      border-y border-r border-slate-200 dark:border-slate-800
                      text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:w-6 hover:pl-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500
                      shadow-[4px_0_12px_-4px_rgba(0,0,0,0.1)]
                      transition-all duration-300 ease-out cursor-pointer group"
          title={t('expand_menu')}
        >
          <ChevronRight 
            aria-hidden="true"
            size={16} 
            className="group-hover:scale-110 transition-transform duration-200 opacity-70 group-hover:opacity-100" 
          />
        </button>
      )}

      <Toaster
        position="bottom-right"
        toastOptions={{
          style: {
            background: "#1e293b",
            color: "#fff",
            border: "1px solid #334155",
          },
          success: { iconTheme: { primary: "#10b981", secondary: "#fff" } },
          error: { iconTheme: { primary: "#ef4444", secondary: "#fff" } },
        }}
      />
    </div>
  );
}

export default App;
