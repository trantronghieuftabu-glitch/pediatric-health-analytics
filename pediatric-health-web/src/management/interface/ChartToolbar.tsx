import type { ReactNode } from "react";
import { Maximize2 } from "lucide-react";
import { useWords } from "../state/locale";
import type { ChartActions } from "./chartTypes";

export function ChartTypeChoice<T extends string>({ title, label, value, change, options }: {
  title?: string; label?: string; value: NoInfer<T>; change: (value: NoInfer<T>) => void;
  options: { id: T; vi: string; en: string; disabled?: boolean }[];
}) {
  const { say } = useWords();
  if (options.length <= 1) return null;
  return <label className="mc-chart-choice">
    <span className="mc-sr">{label || `${say("Kiểu biểu đồ", "Chart type")} · ${title}`}</span>
    <select value={value} onChange={event => change(event.target.value as T)}>
      {options.map(item => <option key={item.id} value={item.id} disabled={item.disabled}>{say(item.vi, item.en)}</option>)}
    </select>
  </label>;
}

export function ChartToolbar({ title, actions, children }: { title: string; actions?: ChartActions; children?: ReactNode }) {
  const { say } = useWords();
  const expand = say("Phóng to", "Expand chart");
  return <div className="mc-chart-toolbar">
    {children}
    {actions && <button type="button" disabled={!actions.canExpand} onClick={actions.expand}
      title={expand} aria-label={`${expand} · ${title}`}><Maximize2 size={16} aria-hidden="true" /></button>}
  </div>;
}
