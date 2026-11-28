import { HelpCircle } from "lucide-react";
import { useLanguage } from "../../hooks/useLanguage";
import { Tooltip, type TooltipText } from "./Tooltip";

export function HelpButton({ topic, text }: { topic: string; text: TooltipText }) {
  const { t } = useLanguage();
  return (
    <Tooltip text={text} side="bottom" activation="press">
      <button type="button" aria-label={`${t("context_help")} ${topic}`}
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 hover:text-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 aria-expanded:bg-blue-100 aria-expanded:text-blue-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-blue-300 dark:aria-expanded:bg-blue-950 dark:aria-expanded:text-blue-300">
        <HelpCircle size={15} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
