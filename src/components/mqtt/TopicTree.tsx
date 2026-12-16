import { useState, useEffect } from "react";
import { ChevronRight, ChevronDown, Folder, Copy, Hash, AlignLeft, Braces, LineChart, Binary } from "lucide-react";
import toast from "react-hot-toast";
import { TreeNode, treeChildren, treeNodeCopyValue, treeNodeKey } from "../../lib/mqttTree";
import { parseChartNumber } from "../../lib/mqttRetention";
import { useLanguage } from "../../hooks/useLanguage";

interface TopicTreeProps {
  tree: TreeNode;
  onToggleChart?: (topic: string) => void;
  recordedTopics?: string[];
  hiddenCharts?: string[];
  canAddChart?: boolean;
  viewMode: 'ASCII' | 'HEX';
}

const TreeNodeItem = ({ node, depth, onToggleChart, recordedTopics = [], hiddenCharts = [], canAddChart = true, viewMode }: {
  node: TreeNode;
  depth: number;
  onToggleChart?: (t: string) => void;
  recordedTopics?: string[];
  hiddenCharts?: string[];
  canAddChart?: boolean;
  viewMode: 'ASCII' | 'HEX';
}) => {
  const { t } = useLanguage();
  const [isOpen, setIsOpen] = useState(depth < 2);
  const [flash, setFlash] = useState(false);
  const children = treeChildren(node, viewMode);
  const hasChildren = children.length > 0;
  
  useEffect(() => {
    if (node.value) {
      setFlash(true);
      const timer = setTimeout(() => setFlash(false), 500);
      return () => clearTimeout(timer);
    }
  }, [node.value, node.timestamp]);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const textToCopy = treeNodeCopyValue(node, viewMode);
      if (textToCopy === undefined) return;
      await navigator.clipboard.writeText(textToCopy);
      toast.success(t('mqtt_toast_copied_short'), { duration: 1000, position: "bottom-center", icon: '📋' });
    } catch { toast.error(t('mqtt_copy_failed')); }
  };

  const handleChart = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onToggleChart) onToggleChart(node.fullName);
  };

  const isNumber = node.payloadIsUtf8 !== false && parseChartNumber(node.value) !== undefined;
  const isActive = recordedTopics.includes(node.fullName);
  const isHidden = hiddenCharts.includes(node.fullName);
  const showChartIcon = ((isNumber && canAddChart) || isActive) && viewMode === 'ASCII';
  const chartLabel = t(isActive ? (isHidden ? 'mqtt_chart_show' : 'mqtt_chart_hide') : 'mqtt_tt_show_chart');

  let displayValue = node.value;
  let valueColorClass = "text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800";

  if (viewMode === 'HEX') {
    displayValue = treeNodeCopyValue(node, viewMode);
    valueColorClass = "text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-900/20 font-mono tracking-widest text-xs";
  } else {
    if (node.isJson) {
      valueColorClass = "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 italic";
    } else if (isNumber) {
      valueColorClass = "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 font-bold";
    }
  }

  return (
    <div className="select-none font-mono text-sm">
      <div
        className={`
          group flex items-center gap-1 py-1 px-2 cursor-pointer transition-all duration-200 border-b border-l-2 border-transparent
          ${depth === 0 ? 'ml-0' : 'ml-4'}
          ${flash
            ? "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-900 dark:text-emerald-100"
            : isActive
              ? "bg-emerald-50/60 dark:bg-emerald-900/20 border-l-emerald-500 dark:border-l-emerald-400 hover:bg-emerald-100/60 dark:hover:bg-emerald-900/30 text-slate-700 dark:text-slate-300"
              : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
          }
        `}
        onClick={() => setIsOpen(!isOpen)}
      >
        <div className="w-5 h-5 flex items-center justify-center text-slate-400 shrink-0">
          {hasChildren ? (
            isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />
          ) : <span className="w-4" />}
        </div>

        <div className={`mr-1 shrink-0 ${viewMode === 'HEX' ? "text-purple-500" : (node.isJson ? "text-amber-500" : (hasChildren ? "text-blue-500" : (isNumber ? "text-emerald-500" : "text-slate-500")))}`}>
          {viewMode === 'HEX' ? <Binary size={14}/> : (node.isJson ? <Braces size={14} /> : (hasChildren ? <Folder size={14} /> : (isNumber ? <Hash size={14} /> : <AlignLeft size={14}/>)))}
        </div>

        <span className="font-semibold truncate max-w-[140px] md:max-w-[250px]" title={node.name}>
          {node.name}
        </span>

        {displayValue !== undefined && (
          <div className="ml-auto flex items-center gap-2 min-w-0 pl-4 justify-end flex-1">
            <span 
                className={`truncate max-w-[150px] md:max-w-[400px] lg:max-w-[800px] px-1.5 py-0.5 rounded ${valueColorClass}`} 
                title={viewMode === 'HEX' ? t('mqtt_tt_hex_val') : (node.originalValue || node.value)}
            >
              {displayValue === "" ? (node.isVirtual ? '""' : t('mqtt_payload_empty')) : displayValue}
              {node.jsonTruncated && viewMode === 'ASCII' && <span title={t('mqtt_json_limited')}> …</span>}
            </span>

            <span className="w-16 shrink-0 text-right text-xs font-normal tabular-nums text-slate-400">
              {!node.isVirtual && node.timestamp ? node.timestamp.split(' ')[0] : ""}
            </span>

            <div className="flex w-12 shrink-0 justify-end gap-1">
                {showChartIcon && (
                <button
                    type="button"
                    onClick={handleChart}
                    aria-label={`${chartLabel}: ${node.fullName}`}
                    aria-pressed={isActive && !isHidden}
                    className={`p-1 transition-opacity ${isActive && !isHidden ? "text-emerald-600 opacity-100 hover:text-slate-500" : isActive ? "text-amber-500 opacity-100 hover:text-emerald-500" : "text-slate-400 hover:text-emerald-500 opacity-0 group-hover:opacity-100 focus:opacity-100"}`}
                    title={chartLabel}
                >
                    <LineChart size={14} strokeWidth={isActive && !isHidden ? 2.5 : 2} />
                </button>
                )}

                <button onClick={handleCopy} className="p-1 text-slate-400 hover:text-blue-500 opacity-0 group-hover:opacity-100 transition-opacity" title={t(viewMode === 'HEX' ? 'mqtt_copy_hex' : node.isVirtual ? 'mqtt_copy_json_field' : 'mqtt_copy_text')}>
                <Copy size={12} />
                </button>
            </div>
          </div>
        )}
      </div>

      {isOpen && hasChildren && (
        <div className="border-l border-slate-200 dark:border-slate-800 ml-2.5">
          {children.sort((a,b) => a.name.localeCompare(b.name)).map((child) => (
            <TreeNodeItem 
              key={treeNodeKey(child)}
              node={child} 
              depth={depth + 1} 
              onToggleChart={onToggleChart}
              recordedTopics={recordedTopics}
              hiddenCharts={hiddenCharts}
              canAddChart={canAddChart}
              viewMode={viewMode}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export function TopicTree({ tree, onToggleChart, recordedTopics = [], hiddenCharts = [], canAddChart = true, viewMode }: TopicTreeProps) {
  const children = treeChildren(tree, viewMode);
  const hasData = children.length > 0;
  
  // 1. Inicializa o hook de tradução
  const { t } = useLanguage(); 

  if (!hasData) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-slate-400 opacity-50 select-none">
        <Folder size={48} strokeWidth={1} />
        {/* 2. Aplica a tradução aqui */}
        <p className="mt-2 text-sm font-medium">{t('mqtt_waiting_data')}</p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto pr-1 pb-10">
      {children
        .sort((a, b) => a.name.localeCompare(b.name)) 
        .map((child) => (
          <TreeNodeItem 
            key={treeNodeKey(child)}
            node={child} 
            depth={0} 
            onToggleChart={onToggleChart}
            recordedTopics={recordedTopics}
            hiddenCharts={hiddenCharts}
            canAddChart={canAddChart}
            viewMode={viewMode}
          />
      ))}
    </div>
  );
}
