import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceDot } from 'recharts';
import { Activity, EyeOff, Trash2 } from "lucide-react";
import type { ChartDataPoint } from "../../lib/mqttRetention";
import { formatAxisNumber, formatClock, timeTicks } from "../../lib/mqttChartFormat";
import { useLanguage } from "../../hooks/useLanguage";

interface MqttChartProps {
  topic: string;
  data: ChartDataPoint[];
  skipped: number;
  color: string;
  dark: boolean;
  onHide: () => void;
  onStop: () => void;
}

export function MqttChart({ topic, data, skipped, color, dark, onHide, onStop }: MqttChartProps) {
  const { t } = useLanguage();
  const last = data.length > 0 ? data[data.length - 1] : undefined;
  const axisColor = dark ? "#94a3b8" : "#64748b";
  const ticks = data.length > 0 ? timeTicks(data[0].originalTime, data[data.length - 1].originalTime) : [];

  return (
    <div className="flex h-44 min-w-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-900/50">
        <Activity size={14} className="shrink-0" style={{ color }} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-mono text-xs font-bold text-slate-600 dark:text-slate-300" title={topic}>
          {topic}
        </span>
        <span className="shrink-0 rounded bg-slate-200 px-1.5 py-0.5 font-mono text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
          {last ? last.label : "—"}
        </span>
        {skipped > 0 && (
          <span className="shrink-0 rounded border border-amber-300 px-1.5 py-0.5 text-xs font-bold text-amber-700 dark:border-amber-800 dark:text-amber-400"
            title={t('mqtt_chart_skipped_help')}>
            {skipped} {t('mqtt_chart_skipped')}
          </span>
        )}
        <button type="button" onClick={onHide} aria-label={`${t('mqtt_chart_hide')}: ${topic}`} title={t('mqtt_chart_hide')}
          className="shrink-0 rounded p-1 text-slate-400 transition-colors hover:text-slate-700 dark:hover:text-slate-200">
          <EyeOff size={14} />
        </button>
        <button type="button" onClick={onStop} aria-label={`${t('mqtt_chart_stop')}: ${topic}`} title={t('mqtt_chart_stop')}
          className="shrink-0 rounded p-1 text-slate-400 transition-colors hover:text-red-500">
          <Trash2 size={14} />
        </button>
      </div>

      <div className="relative min-h-0 flex-1" role="img" aria-label={`${topic}: ${last ? last.label : "—"}`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={dark ? "#334155" : "#e2e8f0"} />
            <XAxis
              dataKey="originalTime"
              type="number"
              domain={['dataMin', 'dataMax']}
              ticks={ticks}
              tickFormatter={formatClock}
              tick={{ fontSize: 11, fill: axisColor }}
              tickLine={false}
              axisLine={false}
              height={20}
            />
            <YAxis
              domain={['auto', 'auto']}
              tickFormatter={(value: number) => formatAxisNumber(value)}
              tick={{ fontSize: 11, fill: axisColor }}
              tickLine={false}
              axisLine={false}
              width={56}
            />
            <Tooltip
              labelFormatter={(label) => formatClock(Number(label))}
              formatter={(value) => [String(value), t('mqtt_chart_value')]}
              contentStyle={dark
                ? { backgroundColor: '#0f172a', borderColor: '#1e293b', color: '#f1f5f9', fontSize: '12px', borderRadius: '4px', padding: '4px 8px' }
                : { backgroundColor: '#ffffff', borderColor: '#e2e8f0', color: '#0f172a', fontSize: '12px', borderRadius: '4px', padding: '4px 8px' }}
              itemStyle={{ color, padding: 0 }}
              labelStyle={{ color: axisColor, marginBottom: '2px' }}
            />
            <Line
              type="linear"
              dataKey="value"
              stroke={color}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 0 }}
              isAnimationActive={false}
              connectNulls
            />
            {last && <ReferenceDot x={last.originalTime} y={last.value} r={4} fill={color} stroke="none" />}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
