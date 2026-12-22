import { useId } from "react";

type Mode = "dark" | "light";

interface Palette { bg: string; bar: string; term: string; border: string; fg: string; ok: string; accent: string; status: string; muted: string }

// Cores fixas de cada tema: a miniatura mostra o tema escolhido, não o atual.
const PALETTES: Record<Mode, { normal: Palette; contrast: Palette }> = {
  dark: {
    normal: { bg: "#020617", bar: "#0f172a", term: "#020617", border: "#1e293b", fg: "#cbd5e1", ok: "#34d399", accent: "#2563eb", status: "#0f172a", muted: "#64748b" },
    contrast: { bg: "#000000", bar: "#000000", term: "#000000", border: "#ffffff", fg: "#ffffff", ok: "#5cff8a", accent: "#ffff00", status: "#000000", muted: "#e2e8f0" },
  },
  light: {
    normal: { bg: "#f8fafc", bar: "#e2e8f0", term: "#ffffff", border: "#cbd5e1", fg: "#334155", ok: "#059669", accent: "#2563eb", status: "#e2e8f0", muted: "#94a3b8" },
    contrast: { bg: "#ffffff", bar: "#ffffff", term: "#ffffff", border: "#000000", fg: "#000000", ok: "#005a1f", accent: "#0033aa", status: "#ffffff", muted: "#1e293b" },
  },
};

function MiniInterface({ palette: p }: { palette: Palette }) {
  return (
    <g>
      <rect width="96" height="60" fill={p.bg} />
      {/* barra de atividades */}
      <rect width="9" height="53" fill={p.bar} stroke={p.border} strokeWidth="0.5" />
      <rect x="2.5" y="4" width="4" height="4" rx="1" fill={p.accent} />
      <rect x="2.5" y="12" width="4" height="4" rx="1" fill={p.muted} />
      <rect x="2.5" y="20" width="4" height="4" rx="1" fill={p.muted} />
      <circle cx="7" cy="5" r="1.3" fill={p.ok} />
      {/* terminal */}
      <rect x="12" y="4" width="80" height="33" rx="1.5" fill={p.term} stroke={p.border} strokeWidth="0.8" />
      <rect x="15" y="8" width="30" height="2.5" rx="1" fill={p.ok} />
      <rect x="15" y="14" width="44" height="2.5" rx="1" fill={p.fg} />
      <rect x="15" y="20" width="24" height="2.5" rx="1" fill={p.fg} />
      <rect x="15" y="26" width="36" height="2.5" rx="1" fill={p.muted} />
      {/* barra de comando */}
      <rect x="12" y="41" width="62" height="8" rx="1.5" fill={p.term} stroke={p.border} strokeWidth="0.8" />
      <rect x="15" y="44" width="20" height="2" rx="1" fill={p.muted} />
      <rect x="77" y="41" width="15" height="8" rx="1.5" fill={p.accent} />
      {/* barra de status */}
      <rect y="53" width="96" height="7" fill={p.status} stroke={p.border} strokeWidth="0.5" />
      <rect x="4" y="55.5" width="22" height="2" rx="1" fill={p.fg} />
      <circle cx="90" cy="56.5" r="1.5" fill={p.ok} />
    </g>
  );
}

/** Miniatura da interface no tema dado; "system" mostra claro e escuro em diagonal. */
export function ThemePreview({ mode, contrast }: { mode: Mode | "system"; contrast: boolean }) {
  const clip = useId();
  const variant = contrast ? "contrast" : "normal";
  return (
    <svg viewBox="0 0 96 60" aria-hidden="true" data-theme-preview={mode} className="h-12 w-20 shrink-0 overflow-hidden rounded border border-slate-300 dark:border-slate-600">
      {mode === "system" ? (
        <>
          <defs>
            <clipPath id={clip}><polygon points="0,0 96,0 0,60" /></clipPath>
          </defs>
          <MiniInterface palette={PALETTES.dark[variant]} />
          <g clipPath={`url(#${clip})`}><MiniInterface palette={PALETTES.light[variant]} /></g>
        </>
      ) : (
        <MiniInterface palette={PALETTES[mode][variant]} />
      )}
    </svg>
  );
}
