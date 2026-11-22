import { gateway, collection, type Row } from "../network/client";
export interface ForecastRecord extends Row {
  forecast_period: string;
  disease_group: string;
  previous_cases: number;
  predicted_cases: number;
  change_percent: number | null;
  trend: string;
  risk_level: string;
  age_group?: string;
}
export async function forecastRecords(
  kind: "group-summary" | "results",
  period: string,
  signal?: AbortSignal,
) {
  const rows = collection(
    await gateway.send("/api/forecast/" + kind, {
      query: { forecast_period: period },
      signal,
    }),
  );
  if (
    rows.some(
      (row) =>
        typeof row.forecast_period !== "string" ||
        typeof row.disease_group !== "string" ||
        typeof row.predicted_cases !== "number" ||
        !Number.isFinite(row.predicted_cases),
    )
  )
    throw new Error("Invalid Forecast response");
  return rows as ForecastRecord[];
}
export function exactForecastDetails(
  records: ForecastRecord[],
  group: ForecastRecord,
) {
  return records.filter(
    (row) =>
      row.forecast_period === group.forecast_period &&
      row.disease_group === group.disease_group,
  );
}
export const runForecast = (last: string, horizon: number) =>
  gateway.send("/api/forecast/run", {
    method: "POST",
    query: { last_completed_period: last || "auto", forecast_horizon: horizon },
  });
