import type { Row } from "../network/client";
import type { PlotProps } from "./chartTypes";

export const chartLimits = [5, 8, 10];
export const chartLimit = (value: number | undefined) => chartLimits.includes(value ?? 10) ? value ?? 10 : 10;
export function chartCategory(plot: Pick<PlotProps, "categoryKind" | "records">) {
  // Existing callers using ISO periods remain compatible. Other axes declare
  // their meaning explicitly; a line is not necessarily a disease time series.
  return plot.categoryKind ?? (plot.records.some(row => /^\d{4}-\d{2}$/.test(String(row.label))) ? "period" : "item");
}
export const timeCategory = (kind: ReturnType<typeof chartCategory>) => ["period", "month", "year"].includes(kind);

/** Preserve chronological order and real gaps, without replacing observations by zero. */
export function calendarRecords(plot: Pick<PlotProps, "categoryKind" | "records" | "dimensions">): Row[] {
  const kind = chartCategory(plot);
  if (!timeCategory(kind) || !plot.records.length) return plot.records;
  const ordinal = (label: unknown) => kind === "period"
    ? Number(String(label).slice(0, 4)) * 12 + Number(String(label).slice(5)) - 1 : Number(label);
  const valid = (label: unknown) => kind === "period" ? /^\d{4}-(0[1-9]|1[0-2])$/.test(String(label))
    : Number.isInteger(Number(label)) && Number(label) >= 1 && (kind !== "month" || Number(label) <= 12);
  if (!plot.records.every(row => valid(row.label))) return plot.records;
  const ordered = [...plot.records].sort((a, b) => ordinal(a.label) - ordinal(b.label));
  const byPoint = new Map(ordered.map(row => [ordinal(row.label), row]));
  // Repeated labels can carry distinct observations; never silently overwrite them.
  if (byPoint.size !== ordered.length) return ordered;
  const first = kind === "month" ? 1 : ordinal(ordered[0].label);
  const last = kind === "month" ? 12 : ordinal(ordered.at(-1)!.label);
  return Array.from({ length: last - first + 1 }, (_, index) => {
    const point = first + index;
    return byPoint.get(point) ?? { label: kind === "period"
      ? `${Math.floor(point / 12)}-${String(point % 12 + 1).padStart(2, "0")}` : String(point),
      ...Object.fromEntries(plot.dimensions.map(item => [item.key, null])) };
  });
}

const donutPalettes = {
  light: ["#007f78", "#7359d7", "#bb770b", "#247bb5", "#bf4c81", "#408143", "#ba4c2e", "#218b9c", "#4f54a5", "#806537"],
  dark: ["#62d1bf", "#b39bff", "#fadb76", "#64b9ff", "#f28ec4", "#9bd47a", "#f4946f", "#6ed9ea", "#8b9bf5", "#d6ae81"],
};

export type DonutSlice = Row & { share: number | null; fill: string };

/** Preserve the caller's scope and order, including any explicit outside-Top remainder. */
export function donutSeries(records: Row[], field: string, dark = false): DonutSlice[] {
  const total = records.reduce((sum, row) => sum + Number(row[field] ?? 0), 0);
  const palette = dark ? donutPalettes.dark : donutPalettes.light;
  let index = 0;
  return records.map(row => ({
    ...row,
    share: total > 0 && row[field] != null ? Number(row[field]) / total * 100 : null,
    fill: row.other === true ? "var(--mc-muted)" : palette[index++ % palette.length],
  }));
}
