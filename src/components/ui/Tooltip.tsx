import { cloneElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { HTMLAttributes, ReactElement } from "react";
import { createPortal } from "react-dom";

type TooltipSide = "top" | "right" | "bottom";
type TooltipPhase = "waiting" | "entering" | "open" | "leaving";
type TooltipState = { anchor: HTMLElement; phase: TooltipPhase };

const tooltipColors = {
  info: "text-blue-700 dark:text-blue-300",
  success: "text-emerald-700 dark:text-emerald-300",
  warning: "text-amber-800 dark:text-amber-300",
};

type TooltipLine = {
  label?: string;
  text?: string;
  tone?: keyof typeof tooltipColors;
  inline?: boolean;
};

export type TooltipText = string | readonly TooltipLine[];

const HOVER_DELAY_MS = 250;
const HOVER_LEAVE_MS = 120;
const EXIT_MS = 120;

export function Tooltip({ text, side = "top", activation = "hover-focus", children }: {
  text: TooltipText;
  side?: TooltipSide;
  activation?: "hover-focus" | "press";
  children: ReactElement<HTMLAttributes<HTMLElement>>;
}) {
  const id = useId();
  const tip = useRef<HTMLDivElement>(null);
  const leaveTimer = useRef<number>();
  const keyboardFocus = useRef(false);
  const [popup, setPopup] = useState<TooltipState | null>(null);
  const anchor = popup?.anchor;
  const phase = popup?.phase;
  const mounted = Boolean(popup && phase !== "waiting");
  const disclosed = phase === "entering" || phase === "open";

  const cancelLeave = useCallback(() => window.clearTimeout(leaveTimer.current), []);
  const close = useCallback((immediate = false) => {
    cancelLeave();
    setPopup(current => {
      if (!current || immediate || current.phase === "waiting") return null;
      if (current.phase === "leaving") return current;
      return { anchor: current.anchor, phase: "leaving" };
    });
  }, [cancelLeave]);

  const show = (target: HTMLElement, fromHover = false) => {
    cancelLeave();
    setPopup(current => {
      if (current?.anchor === target) {
        if (current.phase === "leaving") return { anchor: target, phase: "open" };
        if (current.phase !== "waiting" || fromHover) return current;
      }
      return { anchor: target, phase: fromHover ? "waiting" : "entering" };
    });
  };
  const leave = () => {
    cancelLeave();
    setPopup(current => current?.phase === "waiting" ? null : current);
    if (!keyboardFocus.current) {
      leaveTimer.current = window.setTimeout(() => close(), HOVER_LEAVE_MS);
    }
  };

  useEffect(() => cancelLeave, [cancelLeave]);
  useEffect(() => {
    if (phase !== "waiting" && phase !== "leaving") return;
    const timer = window.setTimeout(() => {
      setPopup(current => {
        if (current?.phase !== phase || current.anchor !== anchor) return current;
        return phase === "waiting" ? { anchor: current.anchor, phase: "entering" } : null;
      });
    }, phase === "waiting" ? HOVER_DELAY_MS : EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [anchor, phase]);

  useLayoutEffect(() => {
    if (phase !== "entering") return;
    const frame = window.requestAnimationFrame(() => {
      setPopup(current => current?.phase === "entering" && current.anchor === anchor
        ? { anchor: current.anchor, phase: "open" } : current);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [anchor, phase]);

  useLayoutEffect(() => {
    if (!mounted || !anchor || !tip.current) return;
    if (!anchor.getClientRects().length) {
      close(true);
      return;
    }
    const target = anchor.getBoundingClientRect();
    const { width, height } = tip.current.getBoundingClientRect();
    const margin = 8;
    const gap = 7;
    const beside = side === "right" && target.right + gap + width <= window.innerWidth - margin;
    const fitsAbove = target.top >= height + gap + margin;
    const fitsBelow = target.bottom + gap + height <= window.innerHeight - margin;
    const above = fitsAbove && (side !== "bottom" || !fitsBelow);
    const left = beside ? target.right + gap : target.left + (target.width - width) / 2;
    const top = beside ? target.top + (target.height - height) / 2
      : above ? target.top - height - gap : target.bottom + gap;
    tip.current.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - width - margin))}px`;
    tip.current.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - height - margin))}px`;
    tip.current.style.setProperty("--tooltip-x", beside ? "-3px" : "0px");
    tip.current.style.setProperty("--tooltip-y", beside ? "0px" : above ? "3px" : "-3px");
  }, [anchor, close, mounted, side, text]);

  useLayoutEffect(() => {
    if (!anchor) return;
    const dismiss = () => close(true);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const onOutsidePress = (event: PointerEvent) => {
      if (event.target instanceof Node && !anchor.contains(event.target) && !tip.current?.contains(event.target)) {
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    if (activation === "press") document.addEventListener("pointerdown", onOutsidePress, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
      document.removeEventListener("pointerdown", onOutsidePress, true);
    };
  }, [activation, anchor, close]);

  const trigger = cloneElement(children, {
    "aria-describedby": [children.props["aria-describedby"], disclosed && id].filter(Boolean).join(" ") || undefined,
    "aria-expanded": activation === "press" ? disclosed : children.props["aria-expanded"],
    "aria-controls": activation === "press" && disclosed ? id : children.props["aria-controls"],
    onPointerEnter: event => {
      children.props.onPointerEnter?.(event);
      if (activation === "hover-focus" && event.pointerType !== "touch") {
        show(event.currentTarget, true);
      }
    },
    onPointerLeave: event => {
      children.props.onPointerLeave?.(event);
      if (activation === "hover-focus") leave();
    },
    onFocus: event => {
      children.props.onFocus?.(event);
      keyboardFocus.current = activation === "hover-focus" && event.currentTarget.matches(":focus-visible");
      if (keyboardFocus.current) show(event.currentTarget);
    },
    onBlur: event => {
      children.props.onBlur?.(event);
      keyboardFocus.current = false;
      close();
    },
    onClick: event => {
      if (activation === "press" && !disclosed) show(event.currentTarget);
      else close();
      children.props.onClick?.(event);
    },
  });

  return (
    <>
      {trigger}
      {mounted && createPortal(
        <div ref={tip} id={id} role="tooltip" aria-hidden={disclosed ? undefined : true}
          data-phase={phase}
          onPointerEnter={activation === "hover-focus" ? cancelLeave : undefined}
          onPointerLeave={activation === "hover-focus" ? leave : undefined}
          className="serialhub-tooltip fixed z-[100] max-w-[min(20rem,calc(100vw-1rem))] whitespace-pre-line break-words rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs leading-relaxed text-slate-800 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
          {typeof text === "string" ? text : (
            <div className="space-y-1.5">
              {text.map(({ label, text: value, tone, inline }, index) => (
                <div key={index}>
                  {label && (
                    <strong className={`font-bold ${inline ? "" : "block"} ${tone ? tooltipColors[tone] : ""}`}>
                      {label}{inline && value ? ": " : ""}
                    </strong>
                  )}
                  {value}
                </div>
              ))}
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
