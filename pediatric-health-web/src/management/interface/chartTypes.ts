import type { Row } from "../network/client";
import type { ReactNode } from "react";
export type ChartActions = { expand: () => void; canExpand: boolean };
export type ChartMode = "line" | "bar" | "donut" | "area" | "combo" | "grouped" | "stacked" | "lollipop" | "treemap" | "small-multiples" | "packed-bubble";
export type PlotProps = {
  /** Meaning of a category and a series, independent of the chosen chart shape. */
  categoryKind?: "period" | "month" | "year" | "disease" | "locality" | "fixed" | "item";
  seriesKind?: "disease" | "year";
  stateKey?: string;
  records: Row[];
  dimensions: { key: string; label: string; unit?: string; color?: string }[];
  mode?: ChartMode;
  title: string;
  scopeLabel?: string;
  horizontal?: boolean;
  diverging?: boolean;
  showLegend?: boolean;
  colorByCategory?: boolean;
  percentage?: boolean;
  previewLimit?: number;
  scopeIsFinal?: boolean;
  donutOtherLabel?: string;
  interactiveRange?: boolean;
  animate?: boolean;
  seriesInks?: Map<string, { color: string; dash?: string }>;
  tooltipFields?: { key: string; label: string }[];
  allowedModes?: ChartMode[];
  toolbar?: (actions: ChartActions) => ReactNode;
};
