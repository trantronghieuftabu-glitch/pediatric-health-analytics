import { gateway, readRows, type Row } from "../network/client";
export type ReportKind =
  | "calendar"
  | "age"
  | "groups"
  | "leading"
  | "annual"
  | "seasonal"
  | "forecast";
export async function loadReport(
  kind: ReportKind,
  from: string,
  to: string,
  signal: AbortSignal,
): Promise<Row[]> {
  if (kind === "age") {
    const data = await gateway.send<{
      buckets: { age_bucket: string; rows: Row[] }[];
    }>("/api/reports/by-age-months", {
      signal,
      query: { data_type: "predict_current", period_from: from, period_to: to },
    });
    return data.buckets.flatMap((bucket) =>
      bucket.rows.map((row) => ({ ...row, age_bucket: bucket.age_bucket })),
    );
  }
  if (kind === "calendar" || kind === "annual") {
    const [data, observations] = await Promise.all([gateway.send<{
      rows: { year: number; months: { month: number; case_count: number }[] }[];
    }>("/api/reports/by-month-year", {
      signal,
      query: { data_type: "predict_current" },
    }), readRows("/api/dashboard/monthly-statistics", { data_type: "predict_current" }, signal)]);
    // The legacy matrix pads missing months with zero. The observed-period API
    // preserves whether a month exists; never guess this from a zero value.
    const actual = new Map<string, number | null>();
    for (const row of observations) {
      const period = String(row.period);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) ||
        (row.case_count != null && (typeof row.case_count !== "number" || !Number.isFinite(row.case_count))))
        throw new Error("Dữ liệu kỳ quan sát không hợp lệ / Invalid observed-period data");
      if (row.case_count == null || actual.get(period) === null) actual.set(period, null);
      else actual.set(period, (actual.get(period) || 0) + Number(row.case_count));
    }
    const rows = data.rows
      .flatMap((year) =>
        year.months.map((month) => ({
          year: year.year,
          month: month.month,
          period: `${year.year}-${String(month.month).padStart(2, "0")}`,
          case_count: actual.has(`${year.year}-${String(month.month).padStart(2, "0")}`)
            ? actual.get(`${year.year}-${String(month.month).padStart(2, "0")}`)! : null,
        })),
      )
      .filter(
        (row) => (!from || row.period >= from) && (!to || row.period <= to),
      );
    if (kind === "calendar") return rows;
    const grouped = new Map<number, typeof rows>();
    rows.forEach((row) => grouped.set(row.year, [...(grouped.get(row.year) || []), row]));
    return [...grouped].map(([year, months]) => {
      const observed = months.filter((row) => row.case_count != null);
      return { year, case_count: observed.length ? observed.reduce((sum, row) => sum + row.case_count!, 0) : null, observed_months: observed.length, missing_months: months.length - observed.length };
    });
  }
  if (kind === "forecast")
    return readRows(
      "/api/forecast/group-summary",
      { forecast_period: from },
      signal,
    );
  if (kind === "seasonal")
    return readRows("/api/dashboard/seasonal-summary", { limit: 100 }, signal);
  if (kind === "leading")
    return readRows(
      "/api/dashboard/top-disease-groups",
      { limit: 100, data_type: "predict_current" },
      signal,
    );
  return (
    await readRows(
      "/api/dashboard/monthly-statistics",
      { data_type: "predict_current" },
      signal,
    )
  ).filter(
    (row) =>
      (!from || String(row.period) >= from) &&
      (!to || String(row.period) <= to),
  );
}
export function reportHtml(title: string, columns: string[], rows: Row[], labels: Record<string, string> = {}, language: "vi" | "en" = "vi", caption = "", options?: { table: boolean; summary: boolean; metrics: { label: string; value: string }[] }) {
  const escaped = (value: unknown) =>
    String(
      value == null
        ? ""
        : typeof value === "object"
          ? JSON.stringify(value)
          : value,
    ).replace(
      /[&<>"']/g,
      (character) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[character]!,
    );
  const head = columns
    .map((column) => `<th scope="col">${escaped(labels[column] || column)}</th>`)
    .join("");
  const content = rows
    .map(
      (row) =>
        `<tr>${columns.map((column) => `<td>${escaped(row[column])}</td>`).join("")}</tr>`,
    )
    .join("");
  const summary = options?.summary ? `<dl>${options.metrics.map((metric) => `<dt>${escaped(metric.label)}</dt><dd>${escaped(metric.value)}</dd>`).join("")}</dl>` : "";
  const table = options?.table === false ? "" : `<table><thead><tr>${head}</tr></thead><tbody>${content}</tbody></table>`;
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><title>${escaped(title)}</title><style>@page{margin:14mm}body{font:14px/1.6 "Be Vietnam Pro",sans-serif;margin:24px;color:#273637}h1{font-size:22px;font-weight:600;margin-bottom:24px}table{border-collapse:collapse;width:100%}thead{display:table-header-group}td,th{border:1px solid #d6dfe0;padding:8px 10px;text-align:left;overflow-wrap:anywhere}th{font-weight:500;background:#f4f6f7}tr{break-inside:avoid}@media print{body{margin:0}nav,aside,button{display:none}}</style></head><body><h1>${escaped(title)}</h1>${caption ? `<p>${escaped(caption)}</p>` : ""}${summary}${table}</body></html>`;
}
