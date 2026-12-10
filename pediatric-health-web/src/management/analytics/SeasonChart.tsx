import type { ComponentProps, ReactNode } from "react";
import { ChartDisplay, type ChartView } from "../interface/ChartDisplay";
import { ChartToolbar } from "../interface/ChartToolbar";
export { donutView } from "../interface/ChartDisplay";

export const columnView: ChartView = { id: "columns", mode: "bar", vi: "Biểu đồ cột", en: "Columns" };
export const groupedColumnView: ChartView = { id: "grouped-columns", mode: "bar", vi: "Cột nhóm", en: "Grouped columns" };
export const horizontalView: ChartView = { id: "horizontal", mode: "bar", horizontal: true, vi: "Thanh ngang", en: "Horizontal bars" };
export const lineView: ChartView = { id: "line", mode: "line", vi: "Biểu đồ đường", en: "Line" };

export function SeasonChart({ description, controls, className = "", ...plot }: Omit<ComponentProps<typeof ChartDisplay>, "renderToolbar"> & {
  description?: string;
  controls?: ReactNode;
  className?: string;
}) {
  return <section className={`mc-panel mc-season-chart ${className}`} aria-label={plot.title}>
    <ChartDisplay {...plot} focusFollowsView scopeIsFinal
      renderToolbar={(choice, actions) => <header className="mc-season-chart-header">
        <div className="mc-season-chart-heading">
          <h2>{plot.title}</h2>
          {description && <p className="mc-panel-description">{description}</p>}
        </div>
        <ChartToolbar title={plot.title} actions={actions}>{controls}{choice}</ChartToolbar>
      </header>} />
  </section>;
}
