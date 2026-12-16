import { KeyboardEvent, ReactNode, useEffect, useRef } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ModalDialogProps {
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
  panelClassName?: string;
  zIndexClassName?: string;
  /** Id que recebe o foco ao fechar quando o elemento de origem já saiu do DOM. */
  fallbackFocusId?: string;
}

/**
 * Diálogo modal acessível: role="dialog", Esc fecha, Tab fica preso no painel
 * e o foco volta ao elemento que abriu o diálogo ao desmontar.
 */
export function ModalDialog({
  labelledBy,
  onClose,
  children,
  panelClassName = "max-w-sm",
  zIndexClassName = "z-[70]",
  fallbackFocusId,
}: ModalDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      const first = panel.querySelector<HTMLElement>(FOCUSABLE);
      (first ?? panel).focus();
    }
    return () => {
      if (previous && document.contains(previous) && previous !== document.body) {
        previous.focus();
      } else if (fallbackFocusId) {
        document.getElementById(fallbackFocusId)?.focus();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onCloseRef.current();
      return;
    }
    if (event.key !== "Tab" || !panelRef.current) return;
    const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className={`fixed inset-0 bg-black/50 backdrop-blur-sm ${zIndexClassName} flex items-center justify-center p-4 animate-in fade-in`}
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onClick={(e) => e.stopPropagation()}
        className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-h-full overflow-y-auto p-6 outline-none ${panelClassName}`}
      >
        {children}
      </div>
    </div>
  );
}
