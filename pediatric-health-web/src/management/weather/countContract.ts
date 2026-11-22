import { numeric, type Row } from "../network/client";
export interface CountRequest {
  age_group: string;
  gender: string;
  top_k: number;
  preview_mode: "ALL_MODELS" | "PARENT_ELIGIBLE";
  weather_input: "REALTIME_FORECAST" | "LOCAL_DAILY";
  timezone: "Asia/Ho_Chi_Minh";
  latitude?: number;
  longitude?: number;
  anchor_date?: string;
  daily_weather?: Row[];
  weather_context_source?: "observed_historical" | "forecast_runtime";
  current_day_complete?: boolean;
}
export interface Attribution extends Row {
  feature_name: string;
  feature_value: string | number;
  contribution_raw_log_count: number;
  direction: "UP" | "DOWN" | "NEUTRAL";
}
export interface CountDisease extends Row {
  disease_group_id: string;
  disease_name: string;
  rank: number;
  estimated_count_h14: number;
  support_group: string;
  low_support_warning: boolean;
  explanation: {
    base_raw_log_count: number;
    raw_log_count: number;
    estimated_count_h14: number;
    additivity_max_abs_error: number;
    output_space: string;
    factors: Attribution[];
  };
}
export interface CountResponse {
  model_family: "count_v2";
  model_count: 221;
  preview_mode: string;
  anchor_date: string;
  age_group: string;
  gender: string;
  top_k_requested: number;
  returned_count: number;
  eligible_count: number | null;
  empty_reason: string | null;
  results: CountDisease[];
  model_manifest_sha256: string;
  feature_schema_sha256: string;
  ranking_rule_sha256: string;
  policy_snapshot_revision: string | null;
  weather_context_provenance: Record<string, unknown>;
}
export function checkCountResponse(
  value: CountResponse,
  request: CountRequest,
) {
  if (
    !value ||
    value.model_family !== "count_v2" ||
    value.model_count !== 221 ||
    value.age_group !== request.age_group ||
    value.gender !== request.gender ||
    value.preview_mode !== request.preview_mode ||
    (request.weather_input === "LOCAL_DAILY" &&
      value.anchor_date !== request.anchor_date) ||
    value.top_k_requested !== request.top_k ||
    value.weather_context_provenance?.weather_input !== request.weather_input ||
    !Array.isArray(value.results) ||
    value.results.length !== value.returned_count ||
    value.results.length > request.top_k
  )
    throw new Error("Count response does not match this request");
  if (
    ![
      value.model_manifest_sha256,
      value.feature_schema_sha256,
      value.ranking_rule_sha256,
    ].every((hash) => typeof hash === "string" && /^[a-f0-9]{64}$/i.test(hash))
  )
    throw new Error("Missing Count provenance");
  if (
    value.results.length === 0 &&
    !(
      request.preview_mode === "PARENT_ELIGIBLE" &&
      value.eligible_count === 0 &&
      value.empty_reason === "NO_ELIGIBLE_DISEASES"
    )
  )
    throw new Error("Unexpected empty Count response");
  const ids = new Set<string>();
  let previous = Infinity;
  let schema: string[] | undefined;
  for (const [index, disease] of value.results.entries()) {
    const explanation = disease.explanation;
    const expected = numeric(disease.estimated_count_h14);
    if (
      ids.has(disease.disease_group_id) ||
      disease.rank !== index + 1 ||
      expected < 0 ||
      expected > previous ||
      !disease.disease_name ||
      !explanation ||
      explanation.output_space !== "raw_log_expected_encounter_count" ||
      !Array.isArray(explanation.factors) ||
      explanation.factors.length !== 45
    )
      throw new Error("Invalid Count ranking or explanation");
    ids.add(disease.disease_group_id);
    previous = expected;
    const names = explanation.factors.map((factor) => factor.feature_name);
    if (
      new Set(names).size !== 45 ||
      names.some((name) => !name) ||
      (schema && JSON.stringify(schema) !== JSON.stringify(names))
    )
      throw new Error("Invalid ordered Count feature set");
    schema = names;
    let reconstructed = numeric(explanation.base_raw_log_count);
    for (const factor of explanation.factors) {
      const contribution = numeric(factor.contribution_raw_log_count);
      if (
        factor.direction !==
        (contribution > 0 ? "UP" : contribution < 0 ? "DOWN" : "NEUTRAL")
      )
        throw new Error("Invalid attribution direction");
      reconstructed += contribution;
    }
    const raw = numeric(explanation.raw_log_count);
    if (
      Math.abs(reconstructed - raw) > 1e-6 ||
      Math.abs(numeric(explanation.additivity_max_abs_error)) > 1e-6 ||
      Math.abs(numeric(explanation.estimated_count_h14) - expected) >
        1e-6 * Math.max(1, expected) ||
      Math.abs(Math.exp(raw) - expected) > 1e-6 * Math.max(1, expected)
    )
      throw new Error("Count log-space additivity failed");
  }
  return value;
}
