import {
  readRows,
  numeric,
  periodIsValid,
  type Query,
  type Row,
} from "../network/client";
export const observations = (
  name: string,
  query: Query = {},
  signal?: AbortSignal,
) =>
  readRows(
    "/api/dashboard/" + name,
    { data_type: "predict_current", ...query },
    signal,
  );
export function inclusiveAges(min: string, max: string) {
  const lower = min === "" ? undefined : Number(min),
    upper = max === "" ? undefined : Number(max);
  if (
    [lower, upper].some(
      (value) => value !== undefined && (!Number.isInteger(value) || value < 0),
    ) ||
    (lower !== undefined && upper !== undefined && lower > upper)
  )
    throw new Error("Khoảng tháng tuổi không hợp lệ / Invalid age interval");
  return { min_month_age: lower, max_month_age: upper };
}
export function calendarSeries(records: Row[]) {
  const points = new Map<string, number>();
  for (const record of records) {
    const key = String(record.period);
    if (!periodIsValid(key)) throw new Error("Invalid observation period");
    points.set(key, (points.get(key) || 0) + numeric(record.case_count));
  }
  const keys = [...points.keys()].sort();
  if (!keys.length) return [];
  const ordinal = (key: string) =>
    Number(key.slice(0, 4)) * 12 + Number(key.slice(5)) - 1;
  const rows: Row[] = [];
  for (let month = ordinal(keys[0]); month <= ordinal(keys.at(-1)!); month++) {
    const label = `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}`;
    rows.push({ label, cases: points.get(label) ?? null });
  }
  return rows;
}
export function joinDiseaseSeries(groups: { name: string; records: Row[] }[]) {
  const points = groups.map((group) => calendarSeries(group.records)),
    labels = [
      ...new Set(
        points.flatMap((rows) => rows.map((row) => String(row.label))),
      ),
    ].sort();
  return labels.map((label) =>
    Object.assign(
      { label },
      ...points.map((rows, index) => ({
        ["series" + index]:
          rows.find((row) => row.label === label)?.cases ?? null,
      })),
    ),
  );
}
