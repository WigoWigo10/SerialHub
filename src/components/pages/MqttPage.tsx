import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { BenchCaptureControls } from "../bench/BenchCaptureControls";
import { Tooltip } from "../ui/Tooltip";
import { HelpButton } from "../ui/HelpButton";
import { formatBytes } from "../../lib/formatters";
import { ModalDialog } from "../ui/ModalDialog";
import {
  Cloud,
  Wifi,
  WifiOff,
  Trash2,
  Check,
  X,
  Tag,
  Activity,
  BookMarked,
  Save,
  Plus,
  Binary,
  FileText,
  Lock,
  FolderOpen,
  AlertCircle,
  CheckCircle2, 
  Eye,
  EyeOff,
  Skull,
  Loader2,
  Globe,
  LineChart,
  ChevronDown,
  ChevronUp
} from "lucide-react";
import toast from "react-hot-toast";
import { TopicTree } from "../mqtt/TopicTree";
import { MqttChart } from "../mqtt/MqttChart";
import { useMqttStore, MqttProfile } from "../../stores/mqttStore";
import { useLanguage } from "../../hooks/useLanguage";
import { useSettingsStore } from "../../stores/settingsStore";
import { useMqttSessionStore } from "../../stores/mqttSessionStore";
import { mqttCommands } from "../../lib/mqttCommands";
import { mqttOperation } from "../../lib/mqttSession";
import { normalizeProfileName, profileNameTaken, restorableTopics, topicsForProfile, topicsToRestore } from "../../lib/mqttProfiles";
import { MQTT_LIMITS, mqttTopicFits } from "../../lib/mqttLimits";
import { MqttTransport, mqttTransports, isSecureTransport, mqttConfigurationError } from "../../lib/mqttTransport";

const CHART_COLORS = ["#10b981", "#3b82f6", "#f59e0b", "#ec4899", "#8b5cf6"];

const SecurityInput = ({ 
  label, 
  value, 
  isValid, 
  placeholder, 
  onChange,
  onBrowse
}: { 
  label: string, 
  value: string, 
  isValid: boolean | null, 
  placeholder: string, 
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void,
  onBrowse: () => void 
}) => (
  <div className="flex flex-col gap-1">
    <div className="flex justify-between">
      <label className="text-xs font-bold uppercase text-slate-500">{label}</label>
      {value && isValid === false && (
        <span className="text-[10px] text-red-500 font-bold flex items-center gap-1 motion-safe:animate-pulse">
          <AlertCircle size={10} /> Arquivo não encontrado
        </span>
      )}
      {value && isValid === true && (
        <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-1">
          <CheckCircle2 size={10} /> Válido
        </span>
      )}
    </div>
    <div className="flex gap-2 relative">
        <input 
            value={value} 
            onChange={onChange} 
            className={`
                flex-1 px-3 py-2 rounded-lg border bg-white dark:bg-slate-950 text-xs font-mono truncate transition-colors outline-none
                ${isValid === false 
                    ? "border-red-400 focus:border-red-500 text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/10" 
                    : isValid === true 
                        ? "border-emerald-400 focus:border-emerald-500 text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/10"
                        : "border-slate-300 dark:border-slate-700 focus:border-blue-500"
                }
            `}
            placeholder={placeholder} 
        />
        <button onClick={onBrowse} className="px-3 bg-slate-200 dark:bg-slate-800 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-700 transition-colors border border-slate-300 dark:border-slate-700">
            <FolderOpen size={16} className="text-slate-600 dark:text-slate-400"/>
        </button>
    </div>
  </div>
);

export function MqttPage() {
  const { t } = useLanguage();
  const theme = useSettingsStore((state) => state.theme);
  // Store de Perfis
  const { profiles, addProfile, removeProfile, updateProfile } = useMqttStore();
  const [showProfiles, setShowProfiles] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Estados do Modal
  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const [isSecurityModalOpen, setIsSecurityModalOpen] = useState(false);
  const [tempProfileName, setTempProfileName] = useState("");

  // Perfil em uso, identificado pelo id; nomes podem mudar e não identificam o perfil.
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  // Configuração alterada desde o carregamento ou o último salvamento do perfil ativo.
  const [profileDirty, setProfileDirty] = useState(false);
  // Tópicos do perfil assinados automaticamente quando a próxima sessão ficar ativa.
  const [pendingTopics, setPendingTopics] = useState<string[]>([]);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const activeProfile = profiles.find(profile => profile.id === activeProfileId) ?? null;
  const activeProfileName = activeProfile?.name ?? null;
  const restoredSessionRef = useRef<number | null>(null);

  // Modo de Visualização (Texto ou Hexadecimal)
  const [viewMode, setViewMode] = useState<"ASCII" | "HEX">("ASCII");

  // Configurações (Inputs)
  const [broker, setBroker] = useState("broker.hivemq.com");
  const [port, setPort] = useState(1883);
  const [clientId, setClientId] = useState(
    `SerialHub-${Math.floor(Math.random() * 1000)}`
  );
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const [caPath, setCaPath] = useState("");
  const [certPath, setCertPath] = useState("");
  const [keyPath, setKeyPath] = useState("");
  const [transport, setTransport] = useState<MqttTransport>('tcp');
  const [websocketPath, setWebsocketPath] = useState('/mqtt');
  const [transportNeedsReview, setTransportNeedsReview] = useState(false);
  const [reviewProfileId, setReviewProfileId] = useState<string | null>(null);

  const securityBackupRef = useRef({ ca: "", cert: "", key: "", dirty: false });

  // Estados de Validação (null = neutro, true = válido, false = inválido)
  const [caValid, setCaValid] = useState<boolean | null>(null);
  const [certValid, setCertValid] = useState<boolean | null>(null);
  const [keyValid, setKeyValid] = useState<boolean | null>(null);

  // Estado Conexão
  const mqttSnapshot = useMqttSessionStore(state => state.snapshot);
  const reserving = useMqttSessionStore(state => state.reserving);
  const isConnected = mqttSnapshot.status === 'connected';
  const isConnecting = reserving || mqttSnapshot.status === 'connecting' || mqttSnapshot.status === 'stopping';
  const tree = useMqttSessionStore(state => state.tree);
  const monitor = useMqttSessionStore(state => state.monitor);
  const charts = useMqttSessionStore(state => state.charts);
  const discards = useMqttSessionStore(state => state.discards);
  const historyCount = useMqttSessionStore(state => state.messages.length);
  const historyBytes = useMqttSessionStore(state => state.historyBytes);
  const latestCount = useMqttSessionStore(state => state.latest.size);
  const latestBytes = useMqttSessionStore(state => state.latestBytes);
  const chartTopics = [...charts.keys()];
  const hiddenCharts = chartTopics.filter(topic => charts.get(topic)?.hidden);
  const visibleCharts = chartTopics.filter(topic => !charts.get(topic)?.hidden);
  const [chartsCollapsed, setChartsCollapsed] = useState(false);
  const releasedChartsRef = useRef(discards.charts);
  useEffect(() => {
    // Retention may release series (topic evicted, field gone or no longer numeric): say so.
    if (discards.charts > releasedChartsRef.current) toast(t('mqtt_chart_released'), { icon: "📉" });
    releasedChartsRef.current = discards.charts;
  }, [discards.charts, t]);

  // Subscrições e Publish
  const [subTopic, setSubTopic] = useState("serialhub/#");
  const activeSubs = useMqttSessionStore(state => state.subscriptions);
  const [pubTopic, setPubTopic] = useState("serialhub/teste");
  const [pubMessage, setPubMessage] = useState("Olá MQTT!");
  const [retain, setRetain] = useState(false);
  const [pubQos, setPubQos] = useState<0 | 1 | 2>(0);

  // Estados para LWT
  const [lwtTopic, setLwtTopic] = useState("");
  const [lwtPayload, setLwtPayload] = useState("");
  const [lwtQos, setLwtQos] = useState(0);
  const [lwtRetain, setLwtRetain] = useState(false);
  
  // Modal e Backup LWT
  const [isLwtModalOpen, setIsLwtModalOpen] = useState(false);
  const lwtBackupRef = useRef({ topic: "", payload: "", qos: 0, retain: false, dirty: false });

  // Estado para WebSockets
  const useWebsockets = transport === 'ws' || transport === 'wss';

  const openLwtModal = () => {
    lwtBackupRef.current = { topic: lwtTopic, payload: lwtPayload, qos: lwtQos, retain: lwtRetain, dirty: profileDirty };
    setIsLwtModalOpen(true);
  };

  const cancelLwtModal = () => {
    setLwtTopic(lwtBackupRef.current.topic);
    setLwtPayload(lwtBackupRef.current.payload);
    setLwtQos(lwtBackupRef.current.qos);
    setLwtRetain(lwtBackupRef.current.retain);
    setProfileDirty(lwtBackupRef.current.dirty);
    setIsLwtModalOpen(false);
  };

  const confirmLwtModal = () => {
    if (lwtTopic && !lwtTopic.includes("/")) {
      toast(t('mqtt_toast_lwt_hint'), { icon: '💡' });
    }
    const changed = lwtTopic !== lwtBackupRef.current.topic ||
      lwtPayload !== lwtBackupRef.current.payload ||
      lwtQos !== lwtBackupRef.current.qos ||
      lwtRetain !== lwtBackupRef.current.retain;
    if (changed && activeProfileId) setProfileDirty(true);
    setIsLwtModalOpen(false);
  };  

  // --- LÓGICA DE ARQUIVOS ---
  const handleFileSelect = async (setter: (path: string) => void, label: string, extensions: string[]) => {
    try {
      const selected = await open({
        multiple: false,
        filters: [{
          name: label,
          extensions: extensions
        }]
      });
        
      if (selected && typeof selected === 'string') {
        setter(selected);
        toast.success(`${label} ${t('mqtt_toast_file_ok')}`, { icon: '📂' });
      }
    } catch (err) {
      console.error("Error opening file dialog:", err);
      toast.error(t('mqtt_toast_file_err'));
    }
  };

  // --- VALIDAÇÃO EM TEMPO REAL ---
  useEffect(() => {
    const validate = async (path: string, setter: (v: boolean | null) => void) => {
      if (!path) { 
        setter(null); 
        return; 
      }
      try {
        const exists = await invoke<boolean>("check_file_exists", { path });
        setter(exists);
      } catch (e) { 
        setter(false); 
      }
    };

    // Debounce para evitar chamadas excessivas ao Rust
    const timer = setTimeout(() => {
      validate(caPath, setCaValid);
      validate(certPath, setCertValid);
      validate(keyPath, setKeyValid);
    }, 300);

    return () => clearTimeout(timer);
  }, [caPath, certPath, keyPath]);

  // --- LÓGICA DE PERFIS ---
  const handleOpenSaveModal = () => {
    if (!broker) return toast.error(t('mqtt_toast_broker_empty'));
    
    setTempProfileName(activeProfile ? activeProfile.name : t('mqtt_def_profile_name'));
    
    setShowProfiles(false);
    setIsSaveModalOpen(true);
  };

  const handleConfirmSave = (mode: "new" | "update") => {
    const name = normalizeProfileName(tempProfileName);
    if (!name) return toast.error(t('mqtt_toast_invalid_name'));
    const updateId = mode === "update" && activeProfile ? activeProfile.id : null;
    if (profileNameTaken(profiles, name, updateId)) return toast.error(t('mqtt_toast_profile_duplicate'));
    const error = configurationError();
    if (error) return toast.error(t(error));

    if (caValid === false || certValid === false || keyValid === false) {
      return toast.error(t('mqtt_toast_fix_errors'), { icon: '🚫' });
    }

    const savedTopics = topicsForProfile(isConnected, activeSubs, pendingTopics);
    const settings = {
      name, broker, port, clientId, username,
      savedTopics,
      caFilePath: caPath, certFilePath: certPath, keyFilePath: keyPath,
      lwtTopic, lwtPayload, lwtQos, lwtRetain,
      transport, transportNeedsReview: false, websocketPath,
    };
    const id = updateId ?? addProfile(settings);
    if (updateId) updateProfile(updateId, settings);

    setActiveProfileId(id);
    setProfileDirty(false);
    setReviewProfileId(id);
    setPendingTopics(savedTopics);
    setIsSaveModalOpen(false);
    toast.success(t(updateId ? 'mqtt_toast_profile_updated' : 'mqtt_toast_saved'), { icon: '💾' });
  };

  const exitProfile = () => {
    setActiveProfileId(null);
    setProfileDirty(false);
    setReviewProfileId(null);
    setPendingTopics([]);
  };

  // Primeiro clique arma a exclusão; o segundo, no mesmo botão, confirma.
  const handleDeleteProfile = (profile: MqttProfile) => {
    if (pendingDeleteId !== profile.id) { setPendingDeleteId(profile.id); return; }
    removeProfile(profile.id);
    setPendingDeleteId(null);
    if (profile.id === activeProfileId) exitProfile();
    else if (profile.id === reviewProfileId) setReviewProfileId(null);
    toast.success(`${t('mqtt_toast_profile_deleted')}: ${profile.name}`, { icon: '🗑️' });
  };

  const closeProfiles = (restoreFocus = false) => {
    setShowProfiles(false);
    setPendingDeleteId(null);
    if (restoreFocus) document.getElementById("mqtt-profile")?.focus();
  };

  const openSecurityModal = () => {
    securityBackupRef.current = { ca: caPath, cert: certPath, key: keyPath, dirty: profileDirty };
    setIsSecurityModalOpen(true);
  };

  const cancelSecurityModal = () => {
    setCaPath(securityBackupRef.current.ca);
    setCertPath(securityBackupRef.current.cert);
    setKeyPath(securityBackupRef.current.key);
    setProfileDirty(securityBackupRef.current.dirty);
    setIsSecurityModalOpen(false);
  };

  const confirmSecurityModal = () => {
    const error = configurationError(false);
    if (error) { toast.error(t(error)); return; }
    if ((certPath && !keyPath) || (!certPath && keyPath)) {
      toast.error(t('mqtt_toast_cert_mismatch'), { icon: "⚠️" });
      return;
    }

    if (caValid === false || certValid === false || keyValid === false) {
      toast.error(t('mqtt_toast_fix_errors'));
      return;
    }

    const changed = caPath !== securityBackupRef.current.ca ||
      certPath !== securityBackupRef.current.cert ||
      keyPath !== securityBackupRef.current.key;
    if (changed) { if (activeProfileId) setProfileDirty(true); setReviewProfileId(null); }
    setIsSecurityModalOpen(false);
  };

  const handleLoadProfile = async (p: MqttProfile) => {
    setBroker(p.broker); setPort(p.port); setClientId(p.clientId);
    setUsername(p.username || ""); setPassword("");
    setShowPassword(false);
    
    setCaPath(p.caFilePath || ""); 
    setCertPath(p.certFilePath || ""); 
    setKeyPath(p.keyFilePath || "");
    
    setActiveProfileId(p.id);
    setProfileDirty(false);
    setPendingTopics(restorableTopics(p.savedTopics, MQTT_LIMITS.subscriptions, mqttTopicFits));
    closeProfiles();
    toast.success(`${t('mqtt_toast_loaded')}: ${p.name}`);

    setLwtTopic(p.lwtTopic || "");
    setLwtPayload(p.lwtPayload || "");
    setLwtQos(p.lwtQos || 0);
    setLwtRetain(p.lwtRetain || false);
    setTransport(p.transport);
    setTransportNeedsReview(p.transportNeedsReview);
    setReviewProfileId(p.id);
    setWebsocketPath(p.websocketPath || '/mqtt');

    const pathsToCheck = [
      { name: 'CA', path: p.caFilePath },
      { name: 'Cert', path: p.certFilePath },
      { name: 'Key', path: p.keyFilePath }
    ];

    for (const file of pathsToCheck) {
      if (file.path) {
        try {
          const exists = await invoke<boolean>("check_file_exists", { path: file.path });
          if (!exists) {
            toast((_t) => (
              <div className="flex items-start gap-2">
                <AlertCircle className="text-amber-500 mt-1" size={18} />
                <div className="flex flex-col">
                  <span className="font-bold text-slate-700 dark:text-slate-200">{t('mqtt_toast_file_missing')}</span>
                  <span className="text-xs text-slate-500">{t('mqtt_toast_file_missing_desc')} ({file.name})</span>
                </div>
              </div>
            ), { duration: 6000, position: "bottom-right" });
          }
        } catch (e) {
            console.error("Erro ao verificar arquivo no load:", e);
        }
      }
    }
  };

  const hasLwtConfig = !!lwtTopic;

  const handleInputChange = (setter: (val: any) => void, value: any) => {
    setter(value);
    setReviewProfileId(null);
    if (activeProfileId) setProfileDirty(true);
  };

  // Assina os tópicos do perfil uma vez por sessão, quando o monitor fica ativo.
  useEffect(() => {
    if (!isConnected || monitor.phase !== 'live') return;
    const id = mqttSnapshot.session_id;
    if (restoredSessionRef.current === id) return;
    restoredSessionRef.current = id;
    const topics = topicsToRestore(pendingTopics, useMqttSessionStore.getState().subscriptions);
    if (topics.length === 0) return;
    const current = () => useMqttSessionStore.getState().snapshot;
    void (async () => {
      let restored = 0;
      const failed: string[] = [];
      for (const topic of topics) {
        const snapshot = current();
        if (snapshot.session_id !== id || snapshot.status !== 'connected') return;
        try {
          await mqttOperation(id, current,
            () => invoke("subscribe_mqtt", { topic, expectedSessionId: id }),
            () => { useMqttSessionStore.getState().subscription(id, topic, true); restored += 1; });
        } catch {
          failed.push(topic);
        }
      }
      if (current().session_id !== id) return;
      if (restored > 0) toast.success(`${t('mqtt_toast_topics_restored')}: ${restored}`);
      if (failed.length > 0) toast.error(`${t('mqtt_toast_topics_restore_failed')}: ${failed.join(", ")}`);
    })();
  }, [isConnected, monitor.phase, mqttSnapshot.session_id, pendingTopics, t]);

  const handleConnectToggle = async () => {
    const state = useMqttSessionStore.getState();
    if (state.reserving || state.snapshot.status === 'connecting' || state.snapshot.status === 'stopping') return;
    try {
      if (state.snapshot.status === 'connected') await mqttCommands.disconnect();
      else {
        const error = configurationError();
        if (error) { toast.error(t(error)); return; }
        const connectionParams = {
          broker,
          port: Number(port),
          clientId,
          username: username || null,
          password: password || null,
          caPath: caPath || null,
          certPath: certPath || null,
          keyPath: keyPath || null,
          lwtTopic: lwtTopic || null,
          lwtPayload: lwtPayload || null,
          lwtQos: lwtQos,
          lwtRetain: lwtRetain,
          transport,
          websocketPath: useWebsockets ? websocketPath : null,
        };
        await mqttCommands.connect(connectionParams);
      }
    } catch (error) { toast.error(String(error)); }
  };
  const handleCancelConnection = async () => {
    try { await mqttCommands.cancel(); } catch (error) { toast.error(String(error)); }
  };

  const handleSubscribe = async () => {
    if (!isConnected || monitor.phase !== 'live' || !subTopic.trim()) return;
    if (!mqttTopicFits(subTopic) || activeSubs.length >= MQTT_LIMITS.subscriptions) return toast.error(t('mqtt_subscription_limit'));
    if (activeSubs.includes(subTopic))
      return toast(t('mqtt_warn_already_sub'), { icon: "ℹ️" });
      
    try {
      const id = useMqttSessionStore.getState().snapshot.session_id;
      await mqttOperation(id, () => useMqttSessionStore.getState().snapshot,
        () => invoke("subscribe_mqtt", { topic: subTopic, expectedSessionId: id }), () => {
          useMqttSessionStore.getState().subscription(id, subTopic, true);
          toast.success(`${t('mqtt_msg_subscribed')}${subTopic}`);
          setSubTopic("");
        });
    } catch (e) {
      toast.error(t('mqtt_err_sub'));
    }
  };

  const handleUnsubscribe = async (topicToRemove: string) => {
    try {
      const id = useMqttSessionStore.getState().snapshot.session_id;
      await mqttOperation(id, () => useMqttSessionStore.getState().snapshot,
        () => invoke("unsubscribe_mqtt", { topic: topicToRemove, expectedSessionId: id }), () => {
          useMqttSessionStore.getState().subscription(id, topicToRemove, false);
          toast.success(`${t('mqtt_msg_unsubscribed')}${topicToRemove}`, { icon: "🗑️" });
        });
    } catch (e) {
      toast.error(t('mqtt_err_unsub'));
    }
  };

  const handlePublish = async () => {
    if (!isConnected || monitor.phase !== 'live') return;
    try {
      const id = useMqttSessionStore.getState().snapshot.session_id;
      await mqttOperation(id, () => useMqttSessionStore.getState().snapshot, () => invoke("publish_mqtt", {
        expectedSessionId: id,
        topic: pubTopic,
        payload: pubMessage,
        qos: pubQos,
        retain,
      }), () => { toast.success(t('mqtt_msg_published'), {
        duration: 1000,
        icon: "📤",
        position: "bottom-right",
      }); });
    } catch (e) {
      toast.error(t('mqtt_err_pub'));
    }
  };

  const handleStopChart = (topic: string) => {
    useMqttSessionStore.getState().removeChart(topic);
    toast.success(`${t('mqtt_msg_chart_stopped')}${topic}`);
  };
  const handleHideChart = (topic: string) => useMqttSessionStore.getState().setChartHidden(topic, true);
  const handleShowChart = (topic: string) => {
    useMqttSessionStore.getState().setChartHidden(topic, false);
    setChartsCollapsed(false);
  };
  const handleToggleChart = (topic: string) => {
    const state = useMqttSessionStore.getState();
    const series = state.charts.get(topic);
    if (series) { if (series.hidden) handleShowChart(topic); else handleHideChart(topic); return; }
    if (!state.addChart(topic)) {
      toast.error(t(state.charts.size >= MQTT_LIMITS.charts ? 'mqtt_warn_max_charts' : 'mqtt_chart_unavailable'));
    }
  };

  const isAlreadySubscribed = activeSubs.includes(subTopic);
  const hasSecurityConfig = isSecureTransport(transport);
  function configurationError(requireReview = true) {
    return mqttConfigurationError({ transport, transportNeedsReview: requireReview && transportNeedsReview,
      broker, caPath, certPath, keyPath, websocketPath });
  }
  const confirmTransport = () => {
    const error = configurationError(false);
    if (error) { toast.error(t(error)); return; }
    setTransportNeedsReview(false);
    if (reviewProfileId) useMqttStore.getState().updateProfile(reviewProfileId, {
      transport, transportNeedsReview: false, websocketPath,
    });
  };

  const queueDrops = Object.values(monitor.drops).reduce((sum, count) => Math.min(Number.MAX_SAFE_INTEGER, sum + count), 0);
  const totalDiscards = Math.min(Number.MAX_SAFE_INTEGER,
    discards.history + discards.topics + discards.payloads + discards.topicShape + discards.charts + queueDrops);

  const connectionInputClass = "h-[34px] w-full min-w-0 rounded border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-colors shadow-sm disabled:opacity-60";

  return (
    <div
      className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 gap-4 overflow-y-auto lg:overflow-hidden relative"
      onClick={() => closeProfiles()}
    >
      {/* HEADER (Conexão e Perfis) */}
      <div
        className={`flex flex-col bg-white dark:bg-slate-900 rounded-lg shadow-sm border transition-colors duration-300 relative z-20 ${
          activeProfileName
            ? "border-emerald-500/30 dark:border-emerald-800/50"
            : "border-slate-200 dark:border-slate-800"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* --- BARRA DE STATUS SUPERIOR --- */}
        {activeProfileName && (
          <div className="w-full bg-emerald-100/80 dark:bg-emerald-900/40 border-b border-emerald-200 dark:border-emerald-800/50 px-4 py-1 flex items-center justify-between animate-in fade-in slide-in-from-top-2 rounded-t-lg">
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-emerald-500 motion-safe:animate-pulse" />
              <span className="text-xs uppercase font-bold text-emerald-700 dark:text-emerald-400 tracking-wider">
                {t('mqtt_profile_active')}
              </span>
              <span className="text-xs font-mono font-bold text-emerald-800 dark:text-emerald-200">
                {activeProfileName}
              </span>
              {profileDirty && (
                <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">
                  {t('mqtt_profile_modified')}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
            {profileDirty && (
              <button
                type="button"
                onClick={handleOpenSaveModal}
                disabled={isConnected || isConnecting}
                className="flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 bg-white/60 dark:bg-black/20 hover:bg-white dark:hover:bg-black/40 px-2 py-0.5 rounded transition-all disabled:opacity-50"
              >
                <Save size={11} />
                <span>{t('mqtt_btn_save_changes')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={exitProfile}
              className="flex items-center gap-1 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:text-red-600 dark:hover:text-red-400 bg-white/50 dark:bg-black/20 hover:bg-white dark:hover:bg-black/40 px-2 py-0.5 rounded transition-all"
              title={t('mqtt_tooltip_exit_profile')}
            >
              <X size={10} strokeWidth={3} />
              <span>{t('mqtt_btn_exit_profile')}</span>
            </button>
            </div>
          </div>
        )}

        {/* Endpoint labels remain aligned independently of transport notices. */}
        {isConnected ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" aria-live="polite">
          <span className="flex items-center gap-2 text-sm font-bold text-emerald-700 dark:text-emerald-400">
            <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
            {t('mqtt_connected_to')}
          </span>
          <span className="min-w-0 max-w-full truncate font-mono text-sm text-slate-700 dark:text-slate-200" title={`${broker}:${port}${useWebsockets ? websocketPath : ""}`}>
            {broker}:{port}{useWebsockets ? websocketPath : ""}
          </span>
          <span className={`rounded border px-1.5 py-0.5 text-xs font-bold ${hasSecurityConfig ? "border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400" : "border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400"}`}
            title={t(hasSecurityConfig ? 'mqtt_transport_secure' : 'mqtt_transport_plain')}>
            {transport.toUpperCase()}
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400">{t('mqtt_client_id')}: <span className="font-mono text-slate-700 dark:text-slate-200">{clientId}</span></span>
          {username && <span className="text-xs text-slate-500 dark:text-slate-400">{t('mqtt_user')}: <span className="font-mono text-slate-700 dark:text-slate-200">{username}</span></span>}
          {(caPath || certPath) && <span className="flex items-center gap-1 rounded border border-amber-300 px-1.5 py-0.5 text-xs font-bold text-amber-700 dark:border-amber-800 dark:text-amber-400"><Lock size={12} /> {certPath && keyPath ? "mTLS" : "TLS"}</span>}
          {hasLwtConfig && <span className="flex items-center gap-1 rounded border border-purple-300 px-1.5 py-0.5 text-xs font-bold text-purple-700 dark:border-purple-800 dark:text-purple-400" title={lwtTopic}><Skull size={12} /> LWT</span>}
          <button type="button" onClick={handleConnectToggle} className="ml-auto flex h-[34px] items-center gap-2 whitespace-nowrap rounded-lg border border-red-200 bg-red-50 px-5 text-sm font-bold text-red-600 shadow-sm transition-all hover:bg-red-100 active:scale-95 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-400">
            <WifiOff size={16} />{t('mqtt_disconnect')}
          </button>
        </div>
        ) : (
        <div className="flex flex-col gap-3 p-4">
          <div className={`grid grid-cols-2 items-end gap-3 sm:grid-cols-[4rem_7rem_minmax(0,1fr)_6rem] ${useWebsockets ? "lg:grid-cols-[4rem_7rem_minmax(0,1fr)_6rem_minmax(12rem,0.65fr)]" : ""}`}>
            {/* 1. SELETOR DE PERFIL */}
            <div className="flex flex-col gap-1">
              <label htmlFor="mqtt-profile" className="text-xs font-bold uppercase text-slate-400">{t('mqtt_profile')}</label>
              <div className="relative z-50">
                <button id="mqtt-profile" aria-label={t('mqtt_profile')} aria-expanded={showProfiles} onClick={() => setShowProfiles(!showProfiles)} disabled={isConnected || isConnecting} className={`h-[34px] w-full flex items-center justify-center rounded border transition-colors ${activeProfileName ? "border-emerald-300 text-emerald-600 bg-emerald-50 dark:bg-emerald-900/10" : "border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"}`}><BookMarked size={18} /></button>
                {showProfiles && (
                  <div
                    className="absolute top-10 left-0 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl animate-in fade-in zoom-in-95 z-[60]"
                    onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); closeProfiles(true); } }}
                  >
                    <div className="p-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex justify-between items-center rounded-t-lg">
                      <span className="text-xs font-bold uppercase text-slate-500">{t('mqtt_saved_profiles')}</span>
                      <button type="button" onClick={handleOpenSaveModal} className="text-emerald-600 hover:text-emerald-500 text-xs flex items-center gap-1 font-bold rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"><Plus size={12}/> {t('mqtt_new_profile')}</button>
                    </div>
                    <ul className="max-h-60 overflow-y-auto p-1">
                      {profiles.length === 0 && (
                        <li className="px-2 py-3 text-xs text-slate-500">{t('mqtt_profiles_empty')}</li>
                      )}
                      {profiles.map(p => {
                        const confirming = pendingDeleteId === p.id;
                        return (
                          <li key={p.id} className={`flex items-center gap-1 rounded group ${p.id === activeProfileId ? "bg-emerald-50 dark:bg-emerald-900/20" : "hover:bg-slate-100 dark:hover:bg-slate-800"}`}>
                            <button
                              type="button"
                              onClick={() => handleLoadProfile(p)}
                              aria-current={p.id === activeProfileId ? "true" : undefined}
                              className="flex min-w-0 flex-1 flex-col items-start p-2 text-left rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                            >
                              <span className="w-full truncate text-sm font-medium">{p.name}</span>
                              <span className="w-full truncate text-[11px] text-slate-400 font-mono">{p.broker}:{p.port}</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); handleDeleteProfile(p); }}
                              onBlur={() => { if (confirming) setPendingDeleteId(null); }}
                              aria-label={`${t(confirming ? 'mqtt_profile_delete_confirm' : 'mqtt_profile_delete')}: ${p.name}`}
                              title={t(confirming ? 'mqtt_profile_delete_confirm' : 'mqtt_profile_delete')}
                              className={`mr-1 shrink-0 rounded px-1.5 py-1 text-xs font-bold transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 ${confirming ? "bg-red-600 text-white opacity-100" : "text-slate-400 hover:text-red-500 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100"}`}
                            >
                              {confirming ? t('mqtt_profile_delete_confirm') : <Trash2 size={14} />}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex h-4 items-center gap-1">
                <label htmlFor="mqtt-transport" className="text-xs font-bold uppercase text-slate-400">{t('mqtt_transport_caption')}</label>
                <HelpButton topic={t("mqtt_transport_label")} text={[
                  { text: t("help_mqtt_transport") },
                  { label: "TCP / WS", text: t("help_mqtt_plain"), tone: "warning" },
                  { label: "TLS / WSS", text: t("help_mqtt_secure"), tone: "success" },
                  { label: "WS / WSS", text: t("help_mqtt_websocket_path"), tone: "info" },
                ]} />
              </div>
              <div className="relative">
                <Globe size={14} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <select id="mqtt-transport" aria-label={t('mqtt_transport_label')} value={transport} disabled={isConnected || isConnecting}
                  onChange={e => handleInputChange(setTransport, e.target.value as MqttTransport)}
                  className={`${connectionInputClass} pl-8 pr-2`}>
                  {mqttTransports.map(mode => <option key={mode} value={mode} className="bg-white text-slate-700 dark:bg-slate-900 dark:text-slate-200">{mode.toUpperCase()}</option>)}
                </select>
              </div>
            </div>
            <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:col-span-1">
              <label htmlFor="mqtt-broker" className="text-xs font-bold uppercase text-slate-400">{t('mqtt_broker_label')}</label>
              <input id="mqtt-broker" value={broker} title={broker}
                onChange={e => handleInputChange(setBroker, e.target.value)} disabled={isConnected || isConnecting}
                className={`${connectionInputClass} font-mono`} placeholder="broker.hivemq.com" />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="mqtt-port" className="text-xs font-bold uppercase text-slate-400">{t('mqtt_port_label')}</label>
              <input id="mqtt-port" aria-label={t('mqtt_port_label')} type="number" value={port}
                onChange={e => handleInputChange(setPort, Number(e.target.value))} disabled={isConnected || isConnecting}
                className={`${connectionInputClass} font-mono [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`} />
            </div>
            {useWebsockets && <div className="flex min-w-0 flex-col gap-1 sm:col-span-4 lg:col-span-1">
              <label htmlFor="mqtt-ws-path" className="text-xs font-bold uppercase text-slate-400">{t('mqtt_transport_path_label')}</label>
              <input id="mqtt-ws-path" aria-label={t('mqtt_transport_path_label')} value={websocketPath}
                onChange={e => handleInputChange(setWebsocketPath, e.target.value)} disabled={isConnected || isConnecting}
                className={`${connectionInputClass} font-mono`} placeholder="/mqtt" />
            </div>}
          </div>
          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">{t(hasSecurityConfig ? 'mqtt_transport_secure' : 'mqtt_transport_plain')}</p>
          {transportNeedsReview && <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:border-amber-800 dark:bg-amber-900/10 dark:text-amber-300">
            <p>{t('mqtt_transport_review')}</p>
            <button type="button" onClick={confirmTransport} className="underline font-bold">{t('mqtt_transport_confirm')}</button>
          </div>}
          {/* Credentials and actions stay aligned across TCP, TLS, WS and WSS. */}
          <div className="grid grid-cols-1 items-end gap-3 border-t border-slate-200 pt-3 dark:border-slate-800 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="mqtt-client-id" className="text-xs font-bold uppercase text-slate-400">{t('mqtt_client_id')}</label>
              <input id="mqtt-client-id" value={clientId} onChange={e => handleInputChange(setClientId, e.target.value)}
                disabled={isConnected || isConnecting} className={`${connectionInputClass} font-mono`} />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="mqtt-username" className="text-xs font-bold uppercase text-slate-400">{t('mqtt_user')}</label>
              <input id="mqtt-username" value={username} onChange={e => handleInputChange(setUsername, e.target.value)}
                disabled={isConnected || isConnecting} className={connectionInputClass} placeholder={t('mqtt_user_placeholder')} />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="mqtt-password" className="text-xs font-bold uppercase text-slate-400">{t('mqtt_pass')}</label>
              <div className="relative min-w-0">
                <input id="mqtt-password" type={showPassword ? "text" : "password"} value={password}
                  onChange={e => setPassword(e.target.value)} disabled={isConnected || isConnecting}
                  className={`${connectionInputClass} pr-9 [&::-ms-reveal]:hidden [&::-ms-clear]:hidden`} placeholder={t('mqtt_pass_placeholder')} />
                <button type="button" onClick={() => setShowPassword(!showPassword)} disabled={isConnected || isConnecting || !password}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors disabled:opacity-30" tabIndex={-1}>
                  {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Tooltip text={t(hasSecurityConfig ? 'mqtt_tls_configured' : 'mqtt_tls_configure')} side="bottom">
                <button type="button" onClick={openSecurityModal} disabled={isConnected || isConnecting} aria-label={t('mqtt_tls_configure')}
                  className={`h-[34px] shrink-0 flex items-center justify-center gap-1.5 px-2.5 rounded border text-xs font-bold transition-colors disabled:opacity-50 ${hasSecurityConfig ? "bg-amber-50 border-amber-300 text-amber-600 dark:bg-amber-900/20 dark:border-amber-700 dark:text-amber-400" : "border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"}`}>
                  <Lock size={14} strokeWidth={hasSecurityConfig ? 2.5 : 2} /><span>TLS</span>
                </button>
              </Tooltip>
              <Tooltip text={hasLwtConfig ? `${t('mqtt_lwt_active')} ${lwtTopic}` : t('mqtt_lwt_configure')} side="bottom">
                <button type="button" onClick={openLwtModal} disabled={isConnected || isConnecting} aria-label={t('mqtt_lwt_configure')}
                  className={`h-[34px] shrink-0 flex items-center justify-center gap-1.5 px-2.5 rounded border text-xs font-bold transition-colors disabled:opacity-50 ${hasLwtConfig ? "bg-purple-50 border-purple-300 text-purple-600 dark:bg-purple-900/20 dark:border-purple-700 dark:text-purple-400" : "border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"}`}>
                  <Skull size={14} strokeWidth={hasLwtConfig ? 2.5 : 2} /><span>LWT</span>
                </button>
              </Tooltip>
              <button onClick={handleConnectToggle} disabled={isConnecting} className={`justify-center flex-1 sm:flex-none px-6 py-1.5 h-[34px] rounded-lg font-bold text-sm flex items-center gap-2 whitespace-nowrap transition-all shadow-sm active:scale-95 ${isConnected ? "bg-red-50 text-red-600 border border-red-200 hover:bg-red-100 dark:bg-red-900/20 dark:text-red-400 dark:border-red-900/50" : "bg-blue-600 text-white hover:bg-blue-700 hover:shadow-blue-500/25"}`}>{isConnected ? <WifiOff size={16} /> : <Wifi size={16} />}{isConnected ? t('mqtt_disconnect') : (isConnecting ? t('mqtt_connecting') : t('mqtt_connect'))}</button>
            </div>
          </div>
        </div>
        )}
      </div>

      <div className="flex flex-1 shrink-0 flex-col gap-4 lg:min-h-0 lg:shrink lg:flex-row">
        
        {/* COLUNA ESQUERDA: SUBSCRIÇÕES E PUBLICAÇÃO */}
        <div className="grid w-full shrink-0 gap-4 sm:grid-cols-2 lg:flex lg:w-72 lg:flex-col xl:w-80">
          
          {/* 1. SUBSCRIPTIONS PANEL */}
          <div className="p-4 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-col gap-3 shadow-sm">
            <h3 className="font-bold text-xs uppercase text-slate-400 flex items-center gap-2">
              <Tag size={14} className="text-blue-500" /> {t('mqtt_sub_header')}
            </h3>
            <div className="flex gap-2">
              <input
                value={subTopic}
                aria-label={t('mqtt_sub_header')}
                onChange={(e) => setSubTopic(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void handleSubscribe(); }}
                className="min-w-0 flex-1 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono outline-none"
                placeholder={t('mqtt_ph_topic_hash')}
              />
              <Tooltip text={isAlreadySubscribed ? t('mqtt_warn_already_sub') : t('mqtt_tooltip_sub')}>
                <button
                  onClick={handleSubscribe}
                  disabled={!isConnected || monitor.phase !== 'live' || isAlreadySubscribed || !subTopic.trim()}
                  aria-label={isAlreadySubscribed ? t('mqtt_warn_already_sub') : t('mqtt_tooltip_sub')}
                  className={`flex shrink-0 items-center gap-1 whitespace-nowrap px-3 py-1.5 text-xs font-bold rounded border transition-all ${
                    isAlreadySubscribed
                      ? "bg-green-100 text-green-600 border-green-200 dark:bg-green-900/20 dark:text-green-400 dark:border-green-900/50 cursor-default"
                      : "bg-blue-50 text-blue-600 border-blue-200 hover:bg-blue-100 dark:bg-blue-900/20 dark:text-blue-400 dark:border-blue-800 dark:hover:bg-blue-900/40"
                  } disabled:opacity-50`}
                >
                  {isAlreadySubscribed ? <Check size={14} /> : <Plus size={14} />}
                  <span>{t(isAlreadySubscribed ? 'mqtt_sub_btn_done' : 'mqtt_sub_btn')}</span>
                </button>
              </Tooltip>
            </div>
            
            {/* Lista de Tags Ativas */}
            <div className="flex flex-wrap gap-2 mt-1">
              {activeSubs.map((topic) => (
                <span key={topic} className="flex items-center gap-1 rounded border border-blue-200 bg-blue-100 py-0.5 pl-2 pr-1 font-mono text-xs text-blue-700 dark:border-blue-800 dark:bg-blue-900/30 dark:text-blue-300">
                  <button type="button" onClick={() => setSubTopic(topic)} className="font-bold hover:underline" title={t('mqtt_sub_reuse')}>
                    {topic}
                  </button>
                  <button type="button" onClick={() => handleUnsubscribe(topic)}
                    className="rounded p-0.5 hover:bg-white/60 hover:text-red-500 dark:hover:bg-black/20"
                    aria-label={`${t('mqtt_unsub_btn')}: ${topic}`} title={t('mqtt_unsub_btn')}>
                    <X size={12} strokeWidth={3} />
                  </button>
                </span>
              ))}
            </div>
            {!isConnected && pendingTopics.length > 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('mqtt_pending_topics')}: <span className="font-mono">{pendingTopics.join(", ")}</span>
              </p>
            )}
          </div>

          {/* 2. PUBLISH PANEL */}
          <div className="p-4 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-col gap-3 flex-1 shadow-sm">
            <h3 className="font-bold text-xs uppercase text-slate-400 flex items-center gap-2">
              <Cloud size={14} className="text-emerald-500" /> {t('mqtt_publish_title')}
            </h3>
            <input
              value={pubTopic}
              aria-label={t('mqtt_ph_topic')}
              onChange={(e) => setPubTopic(e.target.value)}
              className="w-full px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono outline-none"
              placeholder={t('mqtt_ph_topic')}
            />
            <textarea
              value={pubMessage}
              aria-label={t('mqtt_ph_payload')}
              onChange={(e) => setPubMessage(e.target.value)}
              className="flex-1 w-full px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono resize-none outline-none"
              placeholder={t('mqtt_ph_payload')}
            />
            
            {/* RETAIN E QOS */}
            <div className="flex items-center justify-between gap-3 px-1">
              <button type="button" role="checkbox" aria-checked={retain} onClick={() => setRetain(!retain)}
                className="group flex items-center gap-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
                <span aria-hidden="true" className={`w-4 h-4 rounded border flex items-center justify-center transition-colors shadow-sm ${retain ? "bg-emerald-500 border-emerald-500" : "bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700 group-hover:border-emerald-400"}`}>
                  {retain && <Check size={12} className="text-white" strokeWidth={4} />}
                </span>
                <span className={`text-xs font-bold select-none transition-colors ${retain ? "text-emerald-600 dark:text-emerald-400" : "text-slate-500 group-hover:text-emerald-500"}`}>
                  {t('mqtt_retain_label')}
                </span>
              </button>
              <label className="flex items-center gap-2 text-xs font-bold text-slate-500">
                QoS
                <select value={pubQos} onChange={(e) => setPubQos(Number(e.target.value) as 0 | 1 | 2)}
                  className="rounded border border-slate-300 bg-slate-50 px-1.5 py-1 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500/50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
                  <option value={0}>0</option>
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                </select>
              </label>
            </div>

            <button
              onClick={handlePublish}
              disabled={!isConnected || monitor.phase !== 'live'}
              className="w-full py-2 bg-emerald-600 text-white rounded enabled:hover:bg-emerald-700 text-sm font-bold shadow-sm disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none dark:disabled:bg-slate-800 dark:disabled:text-slate-500"
            >
              {t('mqtt_send_btn')}
            </button>
          </div>
        </div>

        {/* COLUNA DIREITA: EXPLORER E GRÁFICOS */}
        <div className="flex-1 flex flex-col gap-4 min-w-0 min-h-[28rem] lg:min-h-0">
          <div
            className="flex flex-1 min-h-[14rem] flex-col bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm"
          >
            {/* CABEÇALHO DO EXPLORER */}
            <div className="bg-slate-50 dark:bg-slate-900/50 px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap justify-between items-center gap-2 shrink-0">
              <span className="font-bold text-xs uppercase text-slate-500 flex items-center gap-2">
                <Cloud size={14} /> {t('mqtt_explorer_title')}
              </span>

              <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                <section aria-label={t("capture_section")} className="min-w-0">
                  <BenchCaptureControls mqttOnly compact />
                </section>

                {/* Toggle HEX / TXT */}
                <div role="group" aria-label={t('mqtt_view_format')} className="flex bg-slate-200 dark:bg-slate-800 rounded-lg p-0.5 border border-slate-300 dark:border-slate-700">
                  <Tooltip text={t('mqtt_tooltip_view_txt')}>
                    <button
                      type="button"
                      onClick={() => setViewMode("ASCII")}
                      aria-pressed={viewMode === "ASCII"}
                      className={`px-2.5 py-1 rounded-md text-xs font-bold flex items-center gap-1.5 transition-colors ${
                        viewMode === "ASCII"
                          ? "bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-300 shadow-sm"
                          : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                      }`}
                    >
                      <FileText size={12} /> TXT
                    </button>
                  </Tooltip>
                  <Tooltip text={t('mqtt_tooltip_view_hex')}>
                    <button
                      type="button"
                      onClick={() => setViewMode("HEX")}
                      aria-pressed={viewMode === "HEX"}
                      className={`px-2.5 py-1 rounded-md text-xs font-bold flex items-center gap-1.5 transition-colors ${
                        viewMode === "HEX"
                          ? "bg-white dark:bg-slate-700 text-purple-600 dark:text-purple-300 shadow-sm"
                          : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                      }`}
                    >
                      <Binary size={12} /> HEX
                    </button>
                  </Tooltip>
                </div>

                <Tooltip text={t('mqtt_tooltip_clear_history')}>
                  <button
                    type="button"
                    onClick={() => useMqttSessionStore.getState().clearMessages()}
                    className="p-1.5 hover:bg-red-100 dark:hover:bg-red-900/30 text-slate-400 hover:text-red-500 rounded transition-colors"
                    aria-label={t('mqtt_tooltip_clear_history')}
                  >
                    <Trash2 size={14} />
                  </button>
                </Tooltip>
              </div>
            </div>

            {/* RESUMO DE SINCRONIZAÇÃO E RETENÇÃO; os detalhes ficam no painel expansível */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-200 px-3 py-1.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400" aria-label={t('mqtt_retention')}>
              <span title={monitor.error ?? undefined} className={monitor.phase === 'live' ? "text-emerald-700 dark:text-emerald-400" : monitor.phase === 'failed' ? "text-red-600 dark:text-red-400" : ""}>
                {t('mqtt_sync_label')}: {t(`mqtt_sync_${monitor.phase}`)}
              </span>
              <span aria-hidden="true">·</span>
              <span>{t('mqtt_history')}: {historyCount}/{MQTT_LIMITS.historyMessages} ({formatBytes(historyBytes)})</span>
              <span aria-hidden="true">·</span>
              <span>{t('mqtt_latest')}: {latestCount}/{MQTT_LIMITS.latestTopics}</span>
              <span aria-hidden="true">·</span>
              <span title={t('mqtt_discards_help')} className={totalDiscards > 0 ? "font-bold text-amber-700 dark:text-amber-400" : ""}>
                {t('mqtt_discards')}: {totalDiscards}
              </span>
              <details className="basis-full sm:basis-auto">
                <summary className="cursor-pointer select-none hover:underline">{t('mqtt_stats_details')}</summary>
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  <dt className="font-bold">{t('mqtt_history')}</dt>
                  <dd>{historyCount}/{MQTT_LIMITS.historyMessages} · {formatBytes(historyBytes)} / {formatBytes(MQTT_LIMITS.historyBytes)}</dd>
                  <dt className="font-bold">{t('mqtt_latest')}</dt>
                  <dd>{latestCount}/{MQTT_LIMITS.latestTopics} · {formatBytes(latestBytes)} / {formatBytes(MQTT_LIMITS.latestBytes)}</dd>
                  <dt className="font-bold">{t('mqtt_discards')}</dt>
                  <dd>{t('mqtt_history')} {discards.history} · {t('mqtt_latest')} {discards.topics} · {t('mqtt_payload_rejected')} {discards.payloads} · {t('mqtt_topic_rejected')} {discards.topicShape} · {t('mqtt_discards_charts')} {discards.charts}</dd>
                  <dt className="font-bold">{t('mqtt_sync_queue')}</dt>
                  <dd>{monitor.queuedMessages}/{MQTT_LIMITS.syncMessages} · {formatBytes(monitor.queuedBytes)} / {formatBytes(MQTT_LIMITS.syncBytes)}</dd>
                  <dt className="font-bold">{t('mqtt_sync_drops')}</dt>
                  <dd>{queueDrops} ({t('mqtt_sync_capacity')} {monitor.drops.capacity} · {t('mqtt_payload_rejected')} {monitor.drops.oversize} · {t('mqtt_sync_obsolete')} {monitor.drops.obsolete} · {t('mqtt_sync_duplicate')} {monitor.drops.duplicate} · {t('mqtt_sync_invalid')} {monitor.drops.invalid} · {t('mqtt_sync_closed')} {monitor.drops.closed})</dd>
                </dl>
              </details>
              <button type="button" onClick={() => useMqttSessionStore.getState().clearLatest()} className="ml-auto underline hover:text-red-500">{t('mqtt_clear_latest')}</button>
              {monitor.phase === 'failed' && <div className="flex basis-full flex-wrap items-center gap-x-3">
                <span role="alert" className="text-red-600 dark:text-red-400">{t('mqtt_sync_failed_help')}</span>
                <button type="button" onClick={() => useMqttSessionStore.getState().restartMonitor()} className="underline font-bold">{t('mqtt_sync_retry')}</button>
                {isConnecting && <button type="button" onClick={handleCancelConnection} className="underline">{t('mqtt_cancel_connection')}</button>}
              </div>}
            </div>

            <div className="flex-1 p-2 overflow-hidden relative">
              {/* ÁRVORE DE TÓPICOS */}
              <TopicTree
                tree={tree}
                onToggleChart={handleToggleChart}
                recordedTopics={chartTopics}
                hiddenCharts={hiddenCharts}
                canAddChart={chartTopics.length < MQTT_LIMITS.charts}
                viewMode={viewMode}
              />
            </div>

          </div>

          {/* GRÁFICOS */}
          {chartTopics.length > 0 && (
            <section aria-labelledby="mqtt-charts-title" className="flex shrink-0 flex-col gap-2 lg:max-h-[55%] min-h-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="mqtt-charts-title" className="flex items-center gap-2 text-xs font-bold uppercase text-slate-500">
                  <LineChart size={14} aria-hidden="true" /> {t('mqtt_charts_title')} {chartTopics.length}/{MQTT_LIMITS.charts}
                </h2>
                {hiddenCharts.map(topic => (
                  <span key={topic} className="flex items-center gap-1 rounded-full border border-slate-300 py-0.5 pl-2 pr-1 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
                    <span className="max-w-[10rem] truncate font-mono" title={topic}>{topic}</span>
                    <button type="button" onClick={() => handleShowChart(topic)} aria-label={`${t('mqtt_chart_show')}: ${topic}`} title={t('mqtt_chart_show')}
                      className="rounded p-0.5 text-slate-400 hover:text-emerald-500"><Eye size={12} /></button>
                    <button type="button" onClick={() => handleStopChart(topic)} aria-label={`${t('mqtt_chart_stop')}: ${topic}`} title={t('mqtt_chart_stop')}
                      className="rounded p-0.5 text-slate-400 hover:text-red-500"><Trash2 size={12} /></button>
                  </span>
                ))}
                {visibleCharts.length > 0 && (
                  <button type="button" onClick={() => setChartsCollapsed(value => !value)} aria-expanded={!chartsCollapsed} aria-controls="mqtt-charts-grid"
                    className="ml-auto flex items-center gap-1 rounded px-2 py-0.5 text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
                    {chartsCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                    {t(chartsCollapsed ? 'mqtt_charts_expand' : 'mqtt_charts_collapse')}
                  </button>
                )}
              </div>
              {!chartsCollapsed && visibleCharts.length > 0 && (
                <div id="mqtt-charts-grid" className="grid min-h-0 grid-cols-[repeat(auto-fit,minmax(16rem,1fr))] gap-2 overflow-y-auto pr-1">
                  {visibleCharts.map((topic) => {
                    const series = charts.get(topic);
                    return (
                      <MqttChart
                        key={topic}
                        topic={topic}
                        data={charts.get(topic)?.samples ?? []}
                        skipped={series?.skipped ?? 0}
                        color={CHART_COLORS[(series?.colorIndex ?? 0) % CHART_COLORS.length]}
                        dark={theme === 'dark'}
                        onHide={() => handleHideChart(topic)}
                        onStop={() => handleStopChart(topic)}
                      />
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {/* --- OVERLAY DE BLOQUEIO (LOADING) --- */}
      {isConnecting && monitor.phase !== 'failed' && (
        <div className="absolute inset-0 z-50 bg-white/50 dark:bg-slate-900/50 backdrop-blur-sm flex flex-col items-center justify-center animate-in fade-in cursor-wait">
          
          {/* Card Central do Loading */}
          <div className="flex flex-col items-center gap-4 p-8 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-100 dark:border-slate-700 transform scale-110">
            
            <div className="relative">
              <div className="absolute inset-0 bg-blue-500 blur-xl opacity-20 rounded-full motion-safe:animate-pulse"></div>
              <Loader2 size={48} className="text-blue-600 dark:text-blue-400 motion-safe:animate-spin relative z-10" />
            </div>
            
            <div className="flex flex-col items-center gap-1">
              <span className="font-bold text-lg text-slate-700 dark:text-slate-200 motion-safe:animate-pulse">
                {t(mqttSnapshot.status === 'stopping' ? 'mqtt_stopping_connection' : reserving && mqttSnapshot.status !== 'connecting' ? 'mqtt_reserving_connection' : 'mqtt_msg_connecting')}...
              </span>
              <span className="text-xs font-mono text-slate-400 bg-slate-100 dark:bg-slate-900 px-2 py-1 rounded">
                {broker}:{port}
              </span>
            </div>

            {/* Botão de Emergência (Opcional, caso trave muito tempo) */}
            <button 
              onClick={handleCancelConnection}
              disabled={mqttSnapshot.status === 'stopping'}
              className="mt-2 text-[10px] text-red-400 hover:text-red-500 uppercase font-bold tracking-widest hover:underline"
            >
              {t('mqtt_cancel_connection')}
            </button>
          </div>
        </div>
      )}

      {/* --- MODAL DE SEGURANÇA --- */}
      {isSecurityModalOpen && (
        <ModalDialog labelledBy="mqtt-security-dialog-title" onClose={cancelSecurityModal} panelClassName="max-w-md">
              
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-3 text-amber-600 dark:text-amber-500">
                <Lock size={24} />
                <h3 id="mqtt-security-dialog-title" className="font-bold text-lg text-slate-800 dark:text-slate-100">{t('mqtt_modal_tls_title')}</h3>
              </div>
              {(caPath || certPath || keyPath) && (
                <button 
                  onClick={() => {
                    setCaPath(""); setCertPath(""); setKeyPath("");
                    toast.success(t('mqtt_sec_clean_toast'));
                  }}
                  className="text-xs text-red-500 hover:text-red-700 underline font-bold"
                >
                  {t('mqtt_sec_clean')}
                </button>
              )}
            </div>
            
            <p className="text-xs text-slate-500 mb-4 bg-slate-50 dark:bg-slate-950 p-2 rounded border border-slate-100 dark:border-slate-800">
                {t('mqtt_transport_trust')}
            </p>

            <div className="bg-amber-50 dark:bg-amber-900/20 p-3 rounded-lg border border-amber-100 dark:border-amber-800/50 mb-4">
              <p className="text-xs text-amber-800 dark:text-amber-200 font-medium flex items-start gap-2">
                <Activity size={14} className="mt-0.5 shrink-0"/>
                {t('mqtt_transport_client_optional')}
              </p>
            </div>

            <div className="flex flex-col gap-4">
              <SecurityInput 
                label={t('mqtt_sec_lbl_ca')} // "CA Certificate (.crt)"
                value={caPath} isValid={caValid} placeholder="C:\certs\ca.crt" 
                onChange={(e: any) => setCaPath(e.target.value)}
                onBrowse={() => handleFileSelect(setCaPath, 'CA Cert', ['crt', 'pem', 'ca'])}
              />
                
                <div className="p-3 border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50/50 dark:bg-slate-800/20 flex flex-col gap-3">
                  <SecurityInput 
                    label={t('mqtt_sec_lbl_cert')} // "Client Certificate (.crt)"
                    value={certPath} isValid={certValid} placeholder="C:\certs\client.crt"
                    onChange={(e: any) => setCertPath(e.target.value)}
                    onBrowse={() => handleFileSelect(setCertPath, 'Client Cert', ['crt', 'pem'])}
                  />
                  <SecurityInput 
                    label={t('mqtt_sec_lbl_key')} // "Client Private Key (.key)"
                    value={keyPath} isValid={keyValid} placeholder="C:\certs\client.key"
                    onChange={(e: any) => setKeyPath(e.target.value)}
                    onBrowse={() => handleFileSelect(setKeyPath, 'Private Key', ['key', 'pem'])}
                  />
                </div>
            </div>

            <div className="flex justify-end gap-2 mt-6">
              <button onClick={cancelSecurityModal} className="px-4 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 text-sm font-bold transition-colors">
                {t('mqtt_btn_cancel')}
              </button>
              <button 
                onClick={confirmSecurityModal} 
                disabled={caValid === false || certValid === false || keyValid === false}
                className={`px-4 py-2 rounded-lg text-white font-bold text-sm shadow-md transition-all ${(caValid === false || certValid === false || keyValid === false) ? "bg-slate-400 cursor-not-allowed opacity-50" : "bg-emerald-600 hover:bg-emerald-700 active:scale-95"}`}
              >
                {t('mqtt_sec_confirm')}
              </button>
            </div>
          </ModalDialog>
      )}

      {/* MODAL SALVAR PERFIL */}
      {isSaveModalOpen && (
        <ModalDialog labelledBy="mqtt-save-dialog-title" onClose={() => setIsSaveModalOpen(false)} fallbackFocusId="mqtt-profile" zIndexClassName="z-[60]">
            <div className="flex items-center gap-3 mb-4 text-emerald-600 dark:text-emerald-500">
              <Save size={24} />
              <h3 id="mqtt-save-dialog-title" className="font-bold text-lg text-slate-800 dark:text-slate-100">
                {t('mqtt_modal_save_title')}
              </h3>
            </div>

            <div className="flex flex-col gap-2 mb-6">
              <label htmlFor="mqtt-profile-name" className="text-xs font-bold uppercase text-slate-500">
                {t('mqtt_modal_save_name')}
              </label>
              <input
                id="mqtt-profile-name"
                autoFocus
                value={tempProfileName}
                onChange={(e) => setTempProfileName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleConfirmSave(activeProfile ? "update" : "new")}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:ring-2 focus:ring-emerald-500/50 transition-all font-medium text-slate-700 dark:text-slate-200"
                placeholder={t('mqtt_save_ph')}
              />
              <p className="text-[10px] text-slate-400">
                {t('mqtt_save_will_save')} {broker}:{port} {t('mqtt_save_creds')}
              </p>
            </div>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setIsSaveModalOpen(false)}
                className="px-4 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 text-sm font-bold transition-colors"
              >
                {t('mqtt_btn_cancel')}
              </button>
              {activeProfile && (
                <button
                  type="button"
                  onClick={() => handleConfirmSave("new")}
                  className="px-4 py-2 rounded-lg border border-emerald-600 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 text-sm font-bold transition-colors"
                >
                  {t('mqtt_btn_save_as_new')}
                </button>
              )}
              <button
                type="button"
                onClick={() => handleConfirmSave(activeProfile ? "update" : "new")}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-lg shadow-emerald-500/20 transition-all active:scale-95"
              >
                {activeProfile ? t('mqtt_btn_update_profile') : t('mqtt_btn_save')}
              </button>
            </div>
          </ModalDialog>
      )}

      {/* --- MODAL LWT --- */}
      {isLwtModalOpen && (
        <ModalDialog labelledBy="mqtt-lwt-dialog-title" onClose={cancelLwtModal}>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-3 text-purple-600 dark:text-purple-500">
                <Skull size={24} />
                <h3 id="mqtt-lwt-dialog-title" className="font-bold text-lg text-slate-800 dark:text-slate-100">{t('mqtt_modal_lwt_title')}</h3>
              </div>
              {(lwtTopic || lwtPayload || lwtQos !== 0 || lwtRetain) && (
                <button 
                  onClick={() => {
                    setLwtTopic("");
                    setLwtPayload("");
                    setLwtQos(0);
                    setLwtRetain(false);
                  }} 
                  className="text-xs text-red-500 hover:text-red-700 underline font-bold"
                >
                  {t('mqtt_btn_clean')}
                </button>
              )}
            </div>
            
            <p className="text-xs text-slate-500 mb-4 bg-slate-50 dark:bg-slate-950 p-2 rounded border border-slate-100 dark:border-slate-800">
              {t('mqtt_modal_lwt_desc')}
            </p>

            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="mqtt-lwt-topic" className="text-xs font-bold uppercase text-slate-500">{t('mqtt_lwt_topic')}</label>
                <input 
                  id="mqtt-lwt-topic"
                  value={lwtTopic} 
                  onChange={e => setLwtTopic(e.target.value)} 
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono outline-none focus:border-purple-500" 
                  placeholder={t('mqtt_ph_lwt_topic')} 
                />
              </div>
              
              <div className="flex flex-col gap-1">
                <label htmlFor="mqtt-lwt-payload" className="text-xs font-bold uppercase text-slate-500">{t('mqtt_lwt_payload')}</label>
                <input 
                  id="mqtt-lwt-payload"
                  value={lwtPayload} 
                  onChange={e => setLwtPayload(e.target.value)} 
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono outline-none focus:border-purple-500" 
                  placeholder={t('mqtt_ph_lwt_payload')} 
                />
              </div>

              <div className="flex gap-4 mt-1">
                <div className="flex flex-col gap-1 flex-1">
                  <label htmlFor="mqtt-lwt-qos" className="text-xs font-bold uppercase text-slate-500">{t('mqtt_qos_label')}</label>
                  <select id="mqtt-lwt-qos" value={lwtQos} onChange={e => setLwtQos(Number(e.target.value))} className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm outline-none">
                    <option value={0}>0 - At Most Once</option>
                    <option value={1}>1 - At Least Once</option>
                    <option value={2}>2 - Exactly Once</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1 justify-end pb-2">
                  <button type="button" role="checkbox" aria-checked={lwtRetain} className="flex items-center gap-2 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500" onClick={() => setLwtRetain(!lwtRetain)}>
                    <div aria-hidden="true" className={`w-4 h-4 rounded border flex items-center justify-center ${lwtRetain ? "bg-purple-600 border-purple-600" : "border-slate-400"}`}>
                      {lwtRetain && <Check size={12} className="text-white" strokeWidth={3}/>}
                    </div>
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400 select-none">{t('mqtt_lbl_retain_caps')}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 mt-6">
              <button onClick={cancelLwtModal} className="px-4 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 text-sm font-bold transition-colors">
                {t('mqtt_btn_cancel')}
              </button>
              <button onClick={confirmLwtModal} className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-bold text-sm shadow-md active:scale-95 transition-all">
                {t('mqtt_btn_save_lwt')}
              </button>
            </div>
          </ModalDialog>
      )}

    </div>
  );
}
