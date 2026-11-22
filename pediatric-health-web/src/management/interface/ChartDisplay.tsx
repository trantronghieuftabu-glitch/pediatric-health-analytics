import { useState, type ComponentProps, type ReactNode } from "react";
import type { ChartActions } from "./chartTypes";
import { Plot } from "./Plot";
import { useWords } from "../state/locale";
import { useSavedState, stateRules as rules } from "../state/screenState";

type PlotProps = ComponentProps<typeof Plot>;
export type ChartView = {
  id: string;
  vi: string;
  en: string;
  mode: PlotProps["mode"];
  horizontal?: boolean;
};

/** A view choice is local presentation state. It never reloads its source data. */
export function ChartDisplay({ views, renderToolbar, ...plot }: Omit<PlotProps, "mode" | "horizontal"> & { views: ChartView[]; renderToolbar?: (choice: ReactNode, actions: ChartActions) => ReactNode }) {
  const { say } = useWords();
  const [selection, setSelection] = useSavedState(`chart:${plot.stateKey || plot.title}`, views[0].id, rules.oneOf(views.map(v => v.id)));
  const view = views.find((item) => item.id === selection) || views[0];
  const choice = <label className="mc-chart-choice">
        <span className="mc-sr">{say("Kiểu biểu đồ", "Chart type")} · {plot.title}</span>
        <select value={view.id} onChange={(event) => setSelection(event.target.value)}>
          {views.map((item) => <option key={item.id} value={item.id}>{say(item.vi, item.en)}</option>)}
        </select>
      </label>;
  return <div className="mc-chart-display">
    {!renderToolbar && <div className="mc-chart-viewbar">{choice}</div>}
    <Plot stateKey="ChartDisplay-Plot-0" {...plot} mode={view.mode} horizontal={view.horizontal} toolbar={renderToolbar ? (actions) => renderToolbar(choice, actions) : plot.toolbar} />
  </div>;
}

export const timelineViews: ChartView[] = [
  { id: "line", vi: "Biểu đồ đường", en: "Line", mode: "line" },
  { id: "area", vi: "Biểu đồ miền", en: "Area", mode: "area" },
];
export const annualViews: ChartView[] = [
  { id: "column", vi: "Biểu đồ cột", en: "Columns", mode: "bar" },
  { id: "line", vi: "Biểu đồ đường", en: "Line", mode: "line" },
];
export const distributionViews: ChartView[] = [
  { id: "packed-bubble", vi: "Vòng tròn phân bố", en: "Packed Bubble", mode: "packed-bubble" },
  { id: "treemap", vi: "Biểu đồ ô diện tích", en: "Treemap", mode: "treemap" },
];
const rankedView: ChartView = { id: "ranked", vi: "Thanh xếp hạng", en: "Ranked bars", mode: "bar", horizontal: true };
export const rankedViews: ChartView[] = [rankedView, distributionViews[1]];
export const monthlyViews: ChartView[] = [annualViews[0], rankedView];
export const seasonalViews: ChartView[] = [
  { id: "grouped", vi: "Thanh so sánh", en: "Grouped bars", mode: "grouped" },
  { id: "lollipop", vi: "So sánh điểm", en: "Lollipop comparison", mode: "lollipop" },
];
