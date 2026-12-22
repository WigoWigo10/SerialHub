import { invoke } from "@tauri-apps/api/core";
import { useSettingsStore } from "../stores/settingsStore";
import { sendAction, sendSerialBytes, sendSerialText } from "./serialActions";
import type { MacroPayload } from "./serialMacros";

/**
 * Envia pelo mesmo caminho do botão Enviar: sessão esperada e bytes aceitos
 * conferidos. `sessionId` prende o envio a uma sessão já observada (gatilhos).
 */
export async function sendPayload(payload: MacroPayload, sessionId?: number) {
  const done = await sendAction(async () => {
    const expectedSessionId = sessionId ?? useSettingsStore.getState().serialSessionId;
    if (payload.kind === "bytes") {
      await sendSerialBytes(payload.bytes, content => invoke<number>("write_serial_bytes", { content, expectedSessionId }));
    } else {
      await sendSerialText(payload.content, content => invoke<number>("write_serial", { content, expectedSessionId }));
    }
    return true;
  }, value => useSettingsStore.setState({ sendOperationPending: value }));
  if (!done) throw new Error("outro envio em andamento");
}
