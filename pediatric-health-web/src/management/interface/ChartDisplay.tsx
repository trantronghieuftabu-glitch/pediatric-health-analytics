import type { ComponentProps, ReactNode } from "react";
import type { ChartActions } from "./chartTypes";
import { Plot } from "./Plot";
import { ChartToolbar, ChartTypeChoice } from "./ChartToolbar";
import { useSavedState, stateRules as rules } from "../state/screenState";

type PlotProps = ComponentProps<typeof Plot>;
export type ChartView = {
  id: string;
  vi: string;
  en: string;
  mode: PlotProps["mode"];
  horizontal?: boolean;
  verticalStack?: boolean;
  percentage?: boolean;
  renderCanvas?: PlotProps["renderCanvas"];
};

/** A view choice is local presentation state. It never reloads its source data. */
export function ChartDisplay({ views, renderToolbar, ...plot }: Omit<PlotProps, "mode" | "horizontal"> & { views: ChartView[]; renderToolbar?: (choice: ReactNode, actions: ChartActions) => ReactNode }) {
  const [selection, setSelection] = useSavedState(`chart:${plot.stateKey || plot.title}`, views[0].id, rules.oneOf(views.map(v => v.id)));
  const view = views.find((item) => item.id === selection) || views[0];
  const choice = <ChartTypeChoice title={plot.title} value={view.id} change={setSelection} options={views} />;
  return <div className="mc-chart-display">
    <Plot stateKey="ChartDisplay-Plot-0" {...plot} mode={view.mode} horizontal={view.horizontal}
      verticalStack={view.verticalStack ?? plot.verticalStack} percentage={view.percentage ?? plot.percentage}
      focusFollowsView={plot.focusFollowsView ?? true}
      renderCanvas={view.renderCanvas ?? plot.renderCanvas} toolbar={actions => renderToolbar ? renderToolbar(choice, actions)
        : <ChartToolbar title={plot.title} actions={actions}>{choice}</ChartToolbar>} />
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
export const donutView: ChartView = { id: "donut", mode: "donut", vi: "Donut", en: "Donut" };
export const compositionViews = [rankedView, annualViews[0], donutView, distributionViews[1]];
export const seasonalViews: ChartView[] = [
  { id: "grouped", vi: "Thanh so sánh", en: "Grouped bars", mode: "grouped" },
  { id: "lollipop", vi: "So sánh điểm", en: "Lollipop comparison", mode: "lollipop" },
];
