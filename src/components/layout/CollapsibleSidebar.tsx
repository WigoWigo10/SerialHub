import type { ReactNode } from "react";

export function CollapsibleSidebar({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      ref={(element) => { if (element) element.inert = !open; }}
      className={`shrink-0 overflow-hidden bg-white transition-[width,opacity] duration-300 ease-[cubic-bezier(0.25,0.1,0.25,1.0)] motion-reduce:transition-none dark:bg-slate-900 ${open
        ? "w-64 border-r border-slate-200 opacity-100 dark:border-slate-800"
        : "w-0 opacity-0"}`}
    >
      <div className="flex h-full w-64 flex-col">
        {children}
      </div>
    </div>
  );
}
