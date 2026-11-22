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

/** At most eight slices. Aggregation changes presentation only, retaining the denominator. */
export function compositionRecords(records: Row[], field: string, otherLabel: string): Row[] {
  if (records.length <= 8 || records.some(row => typeof row[field] !== "number" || !Number.isFinite(row[field]) || Number(row[field]) < 0)) return records;
  const ordered = records.filter(row => !row.other).sort((a, b) => Number(b[field]) - Number(a[field]));
  const total = records.reduce((sum, row) => sum + Number(row[field]), 0);
  // A monthly composition may already contain unlisted encounters. Merge that
  // remainder into the same Other slice rather than showing two grouped slices.
  const tail = [...ordered.slice(7), ...records.filter(row => row.other)].reduce((sum, row) => sum + Number(row[field]), 0);
  return [...ordered.slice(0, 7), { label: otherLabel, [field]: tail, percentage: total ? tail / total * 100 : null, other: true }];
}
