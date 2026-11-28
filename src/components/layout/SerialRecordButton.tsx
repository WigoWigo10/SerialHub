import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { Circle, Square } from "lucide-react";
import toast from "react-hot-toast";
import { useLanguage } from "../../hooks/useLanguage";
import { recordingAction, suggestSerialLogName, toggleRecording } from "../../lib/serialActions";
import { useSettingsStore } from "../../stores/settingsStore";
import { Tooltip } from "../ui/Tooltip";

export function SerialRecordButton() {
  const { t } = useLanguage();
  const isRecording = useSettingsStore(state => state.isRecording);
  const pending = useSettingsStore(state => state.recordingOperationPending);
  const path = useSettingsStore(state => state.recordingPath);

  const handleToggleRecord = async () => {
    try {
      await recordingAction(async () => {
        const result = await toggleRecording({
          active: () => useSettingsStore.getState().isRecording,
          choose: () => {
            const { activePort, serialParameters } = useSettingsStore.getState();
            return save({
              filters: [{ name: "Serial diagnostic log", extensions: ["log"] }],
              defaultPath: suggestSerialLogName(activePort, serialParameters.baud),
            });
          },
          start: filePath => invoke("start_recording", { filePath }),
          stop: () => invoke("stop_recording"),
        });
        if (result !== "cancelled") toast.success(t(result === "started" ? "serial_record_started" : "serial_record_stopped"));
      }, value => useSettingsStore.setState({ recordingOperationPending: value }));
    } catch (error) { toast.error(String(error), { id: "serial-recording-error" }); }
  };

  const label = t(isRecording ? "serial_record_stop" : "serial_record_label");
  return (
    <Tooltip text={isRecording ? [label, path].filter(Boolean).join("\n") : t("serial_record_help")} side="bottom">
      <button type="button" disabled={pending} aria-busy={pending} onClick={handleToggleRecord}
        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${isRecording
          ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300"
          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"}`}>
        {isRecording ? <Square size={12} aria-hidden="true" className="motion-safe:animate-pulse" /> : <Circle size={12} aria-hidden="true" />}
        {label}
      </button>
    </Tooltip>
  );
}
