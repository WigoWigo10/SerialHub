interface LedProps {
  active: boolean;
  color: 'red' | 'green' | 'yellow' | 'blue' | 'purple';
  label?: string;
  onClick?: () => void;
  interactive?: boolean;
  title?: string;
  ariaLabel?: string;
}

export function LedIndicator({ active, color, label, onClick, interactive, title, ariaLabel }: LedProps) {
  // Mapas de cores para "Aceso" (Brilho intenso) e "Apagado" (Escuro)
  const colors = {
    red:    active ? "bg-red-500 shadow-[0_0_8px_2px_rgba(239,68,68,0.6)]" : "bg-red-900/40 border-red-900",
    green:  active ? "bg-green-500 shadow-[0_0_8px_2px_rgba(34,197,94,0.6)]" : "bg-green-900/40 border-green-900",
    yellow: active ? "bg-yellow-400 shadow-[0_0_8px_2px_rgba(250,204,21,0.6)]" : "bg-yellow-900/40 border-yellow-900",
    blue:   active ? "bg-blue-500 shadow-[0_0_8px_2px_rgba(59,130,246,0.6)]" : "bg-blue-900/40 border-blue-900",
    purple: active ? "bg-fuchsia-500 shadow-[0_0_8px_2px_rgba(217,70,239,0.6)]" : "bg-fuchsia-900/40 border-fuchsia-900",
  };

  const lamp = (
    <div aria-hidden="true" className={`
      w-3 h-3 rounded-full border border-opacity-50 transition-all duration-100
      ${colors[color]}
      ${onClick && interactive ? 'group-hover:opacity-80' : ''}
    `} />
  );
  const text = label && (
    <span className={`text-xs font-bold select-none ${active ? 'text-slate-800 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'}`}>
      {label}
    </span>
  );

  // Pinos controláveis (DTR/RTS) são botões reais: teclado, aria-pressed e disabled.
  if (onClick) {
    return (
      <button type="button" onClick={onClick} disabled={!interactive} aria-pressed={active}
        aria-label={ariaLabel ?? label} title={title ?? label}
        className="group flex flex-col items-center gap-1 rounded px-1 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500">
        {lamp}{text}
      </button>
    );
  }
  return (
    <div className="flex flex-col items-center gap-1" title={title ?? label} role="img" aria-label={ariaLabel ?? `${label ?? ''}: ${active ? 'ON' : 'OFF'}`}>
      {lamp}{text}
    </div>
  );
}
