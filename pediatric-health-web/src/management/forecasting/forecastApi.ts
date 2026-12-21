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
export type ForecastAccuracy = {
  forecast_period: string;
  overall: {
    total_predicted: number;
    total_actual: number;
    total_error: number;
    overall_accuracy_percent: number | null;
  };
  details: {
    disease_group: string;
    predicted_cases: number;
    actual_cases: number;
    error: number;
    accuracy_percent: number | null;
  }[];
};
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
export type ForecastJob = { status: "idle" | "running" | "completed" | "failed"; id?: string; owned?: boolean };
export type ForecastDataStatus = {
  status: string;
  latest_source_period: string | null;
  next_forecast_period: string | null;
  source_missing_periods?: string[];
  source_coverage_warning?: boolean;
};

export const readForecastDataStatus = (signal: AbortSignal) =>
  gateway.send<ForecastDataStatus>("/api/forecast/data-status", { signal });

export const readForecastJob = (signal: AbortSignal) =>
  gateway.send<ForecastJob>("/api/forecast/job-status", { signal });

export const runForecast = () =>
  gateway.send<ForecastJob>("/api/forecast/run", {
    method: "POST",
    query: { last_completed_period: "auto", forecast_horizon: 1 },
  });
