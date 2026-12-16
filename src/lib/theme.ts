import { useSettingsStore } from "../stores/settingsStore";
import { cancelThemeTransition } from "./themeTransition";

// Apply CSS colors directly; changing theme does not require rendering App.
// Animation is coordinated before the store changes by themeTransition.
export function startThemeSync() {
  const root = document.documentElement;

  const applyTheme = (theme: "dark" | "light") => {
    root.classList.toggle("dark", theme === "dark");
    root.classList.toggle("light", theme === "light");
    root.style.colorScheme = theme;
  };

  // Preferência 'system': acompanha prefers-color-scheme do sistema operacional.
  const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : undefined;
  const followSystem = () => {
    if (media) useSettingsStore.getState().applySystemTheme(media.matches);
  };
  media?.addEventListener?.("change", followSystem);
  // Na abertura, resolve sem animação de entrada.
  if (media && useSettingsStore.getState().themePreference === "system") {
    useSettingsStore.setState({ theme: media.matches ? "dark" : "light" });
  }

  applyTheme(useSettingsStore.getState().theme);
  const unsubscribe = useSettingsStore.subscribe((state, previous) => {
    if (state.theme !== previous.theme) applyTheme(state.theme);
  });

  return () => {
    media?.removeEventListener?.("change", followSystem);
    unsubscribe();
    cancelThemeTransition();
  };
}
