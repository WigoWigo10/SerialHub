import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import toast from "react-hot-toast";
import { useSettingsStore } from "../stores/settingsStore";
import { useLanguage } from "./useLanguage";
import { listenSafely } from "../lib/serialPresentation";
import { SerialLineSplitter } from "../lib/serialLines";
import { sanitizeTriggerRules, TriggerEngine, TRIGGER_LOG_LIMIT, type TriggerFire, type TriggerRule } from "../lib/serialTriggers";
import { macroPayload, sanitizeMacros } from "../lib/serialMacros";
import { sendPayload } from "../lib/macroSend";

let permission: Promise<boolean> | undefined;
/** Pede a permissão uma vez; recusa deixa só o aviso dentro do app. */
function notificationsAllowed(): Promise<boolean> {
  permission ??= isPermissionGranted()
    .then(granted => granted || requestPermission().then(state => state === "granted"))
    .catch(() => false);
  return permission;
}

let audio: AudioContext | undefined;
function beep() {
  try {
    audio ??= new AudioContext();
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = 880;
    gain.gain.value = 0.08;
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + 0.15);
  } catch { /* sem áudio disponível: o aviso visual continua */ }
}

/**
 * Avalia linhas completas recebidas (RX) em qualquer tela. Eco local e envios
 * não passam por aqui. Contadores e intervalos recomeçam a cada sessão Serial.
 */
export function useSerialTriggers() {
  const { t } = useLanguage();
  const tRef = useRef(t);
  tRef.current = t;
  const engine = useRef(new TriggerEngine());
  const storedRules = useSettingsStore(state => state.triggers);
  const sessionId = useSettingsStore(state => state.serialSessionId);

  useEffect(() => { engine.current.setRules(sanitizeTriggerRules(storedRules)); }, [storedRules]);

  const splitter = useRef<SerialLineSplitter>();
  useEffect(() => {
    engine.current.reset();
    splitter.current?.reset();
    useSettingsStore.getState().resetTriggerSession();
  }, [sessionId]);

  useEffect(() => {
    const act = (rule: TriggerRule, fire: TriggerFire, firedSession: number) => {
      const store = useSettingsStore.getState();
      store.recordTriggerFire(fire, TRIGGER_LOG_LIMIT);
      const title = `${tRef.current("trigger_fired")}: ${rule.pattern}`;
      if (rule.notify) {
        toast(`${title}\n${fire.line}`, { duration: 5000 });
        void notificationsAllowed().then(allowed => { if (allowed) sendNotification({ title, body: fire.line }); });
      }
      if (rule.sound) beep();
      if (rule.pauseScroll) useSettingsStore.setState(state => ({ scrollPauseRequest: state.scrollPauseRequest + 1 }));
      if (rule.macroId) {
        const macro = sanitizeMacros(store.macros).find(item => item.id === rule.macroId);
        const payload = macro ? macroPayload(macro) : null;
        if (!payload) { toast.error(tRef.current("trigger_macro_missing")); return; }
        if (!store.connected) return;
        // Preso à sessão do disparo; falhas não são reenviadas.
        sendPayload(payload, firedSession).catch(error => toast.error(`${tRef.current("trigger_macro_failed")} ${error}`));
      }
    };
    const current = new SerialLineSplitter(line => {
      const store = useSettingsStore.getState();
      if (!store.triggersEnabled) return;
      for (const { rule, fire } of engine.current.evaluate(line, Date.now())) act(rule, fire, store.serialSessionId);
    });
    splitter.current = current;
    const stop = listenSafely<{ payload: number[] }>(
      callback => listen<number[]>("serial-data", callback),
      event => current.receive(new Uint8Array(event.payload)),
      error => console.error("Falha ao acompanhar gatilhos:", error),
    );
    return () => { stop(); if (splitter.current === current) splitter.current = undefined; };
  }, []);
}
