/** Synthetic API scenarios for isolated tests only. Never imported by application entrypoints. */
import { render, fireEvent, screen, within } from "@testing-library/react";
import { vi } from "vitest";
import ManagementApplication from "../application/ManagementApplication";
import { gateway } from "../network/client";
import { icdOptions, icdDiseases, icdResult, icdOverview } from "./diseaseScenario";
import type { DiseaseView } from "../analytics/diseases/diseaseApi";
export const operator = {
  id: 7,
  username: "qa-operator",
  full_name: "QA Operator",
  role: "admin",
  is_active: true,
  permissions: [] as string[],
};
export const topic = {
  id: 9,
  disease_group_id: "169",
  disease_name: "Nhóm kiểm thử A",
  factor_type: "WEATHER",
  factor_key: "temperature",
  factor_value: null,
  title: "Topic kiểm thử",
  note: "",
  version: 2,
  archived: false,
  enabled: true,
  visibility_version: 0,
  bibliography_ready: true,
  documents_on: 1,
  documents_off: 0,
};
export const document = {
  source_id: 22,
  title: "Document scenario",
  provider_id: "WHO",
  external_id: "test-source",
  journal: null,
  publication_year: 2025,
  original_url: "https://www.who.int/example",
  version: 1,
  visible: true,
  added: true,
  deleted: false,
};
export const policyRows = () =>
  Array.from({ length: 221 }, (_, index) => ({
    disease_group_id: String(index + 1),
    disease_name: `Nhóm kiểm thử ${index + 1}`,
    enabled: true,
    explicit_policy: index < 5,
    policy_version: index < 5 ? 1 : 0,
    reason: null,
  }));
export function countResult() {
  return {
    model_family: "count_v2",
    model_count: 221,
    preview_mode: "ALL_MODELS",
    anchor_date: "2026-11-11",
    age_group: "1-5 tuổi",
    gender: "Nam",
    top_k_requested: 5,
    returned_count: 1,
    eligible_count: null,
    empty_reason: null,
    model_manifest_sha256: "1".repeat(64),
    feature_schema_sha256: "2".repeat(64),
    ranking_rule_sha256: "3".repeat(64),
    policy_snapshot_revision: null,
    weather_context_provenance: {
      weather_input: "REALTIME_FORECAST",
      weather_context_source: "forecast_runtime",
      current_day_complete: false,
    },
    results: [
      {
        disease_group_id: "169",
        disease_name: "Nhóm kiểm thử A",
        rank: 1,
        estimated_count_h14: Math.exp(1),
        support_group: "supported",
        low_support_warning: false,
        explanation: {
          base_raw_log_count: 1,
          raw_log_count: 1,
          estimated_count_h14: Math.exp(1),
          additivity_max_abs_error: 0,
          output_space: "raw_log_expected_encounter_count",
          factors: Array.from({ length: 45 }, (_, index) => ({
            feature_name: "test_feature_" + index,
            feature_value: index,
            contribution_raw_log_count: 0,
            direction: "NEUTRAL",
          })),
        },
      },
    ],
  };
}
const observation = {
  period: "2025-04",
  disease_group: "Nhóm kiểm thử A",
  case_count: 12,
};
const forecast = {
  forecast_period: "2025-05",
  disease_group: "Nhóm kiểm thử A",
  previous_cases: 12,
  predicted_cases: 15,
  change_percent: 25,
  trend: "Tăng",
  risk_level: "Trung bình",
  age_group: "1-5 tuổi",
};
export function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
export function seasonProfileScenario(season = "", source = [
  { year: 2024, month: 1, case_count: 5 }, { year: 2025, month: 5, case_count: 7 },
]) {
  const seasonOf = (month: number) => [12, 1, 2, 3, 4].includes(month) ? "Mùa khô" : "Mùa mưa";
  const monthly = source.filter(row => row.case_count != null && (!season || seasonOf(row.month) === season));
  const total = monthly.reduce((n, row) => n + row.case_count, 0);
  const seasons = ["Mùa khô", "Mùa mưa"].filter(s => monthly.some(row => seasonOf(row.month) === s))
    .map(s => ({ season: s, case_count: monthly.filter(row => seasonOf(row.month) === s).reduce((n, row) => n + row.case_count, 0) }));
  return { total_cases: total, observed_periods: monthly.length, monthly,
    seasons: seasons.map(row => ({ ...row, share: total ? 100 * row.case_count / total : null })),
    ages: seasons.map(row => ({ ...row, age_group: "1-5 tuổi" })),
    groups: monthly.length ? [{ disease_group: "Nhóm kiểm thử A", season: season || "Tất cả mùa", case_count: total }] : [],
    contrast: monthly.length ? [{ disease_group: "Nhóm kiểm thử A", dry_season_cases: seasons.find(s => s.season === "Mùa khô")?.case_count ?? null,
      rainy_season_cases: seasons.find(s => s.season === "Mùa mưa")?.case_count ?? null }] : [],
    peaks: monthly.length ? [{ disease_group: "Nhóm kiểm thử A", peak_month: monthly[0].month, avg_cases: monthly[0].case_count }] : [],
  };
}
export function routeScenario(path: string, query?: URLSearchParams): unknown {
  if (path === "/api/dashboard/seasonal-profile") return seasonProfileScenario(query?.get("season") || "");
  if (path === "/api/notifications/unread-count") return { unread_count: 0 };
  if (path === "/api/notifications") return { items: [], total: 0, offset: 0, limit: 25 };
  if (path === "/api/analytics/diseases/options") return icdOptions;
  if (path === "/api/analytics/diseases") return { items: icdDiseases, total: icdDiseases.length, offset: 0, limit: 25 };
  if (path === "/api/auth/me") return operator;
  if (path === "/api/auth/sessions" || /\/users\/\d+\/sessions$/.test(path))
    return [
      {
        id: 31,
        is_current: true,
        revoked_at: null,
        last_seen_at: "2026-11-11T09:00:00Z",
      },
    ];
  if (path === "/api/admin/users") return [operator];
  if (path === "/api/admin/roles") return { roles: ["admin", "staff"] };
  if (path === "/api/admin/permissions")
    return {
      permissions: [
        { code: "feature.dashboard", label: "Tổng quan", group: "Staff" },
        { code: "feature.reports", label: "Báo cáo", group: "Staff" },
      ],
      default_staff_permissions: ["feature.dashboard"],
    };
  if (path === "/api/admin/weather-ai/parent-eligibility")
    return { total: 221, items: policyRows() };
  if (path === "/api/admin/weather-ai/parent-eligibility/display-settings")
    return { max_groups: 5, version: 0 };
  if (path === "/api/admin/parent-disease-references/groups")
    return [{ disease_group_id: "169", disease_name: "Nhóm kiểm thử" }];
  if (path.endsWith("/history"))
    return {
      events: [
        {
          id: 1,
          actor_user_id: 7,
          old_enabled: null,
          new_enabled: true,
          new_version: 1,
          reason: null,
          created_at: "2026-11-11",
        },
      ],
    };
  if (path === "/api/dashboard/overview")
    return {
      data_type: "predict_current",
      total_records: 120,
      total_cases_from_monthly_statistics: 12,
      total_periods: 1,
      total_disease_groups: 2,
      max_month: { period: "2025-04", case_count: 12 },
      top_disease_group: { disease_group: "Nhóm kiểm thử A", case_count: 12 },
    };
  if (path === "/api/dashboard/periods")
    return [{ period: "2025-04", year: 2025, month: 4 }];
  if (path === "/api/dashboard/disease-groups")
    return [
      { disease_group: "Nhóm kiểm thử A", total_cases: 12 },
      { disease_group: "Nhóm kiểm thử B", total_cases: 3 },
    ];
  if (path === "/api/dashboard/disease-trend") {
    const group = query?.get("disease_group");
    return group ? [{ ...observation, disease_group: group }] : [
      observation,
      { ...observation, disease_group: "Nhóm kiểm thử B", case_count: 3 },
    ];
  }
  if (path === "/api/dashboard/cases-by-age-range")
    return { period: "all", total_cases: 12 };
  if (path === "/api/dashboard/disease-by-age-range")
    return [{ ...observation, period_distribution: [observation] }];
  if (path === "/api/dashboard/cases-by-gender")
    return [{ gender: "Nam", case_count: 12, percentage: 100 }];
  if (path === "/api/dashboard/disease-by-gender")
    return [
      { ...observation, male_cases: 10, female_cases: 2, other_cases: 0 },
    ];
  if (path === "/api/dashboard/disease-season-comparison")
    return [{ ...observation, dry_season_cases: 5, rainy_season_cases: 7 }];
  if (path === "/api/dashboard/summary-card")
    return {
      period: "2025-04",
      total_cases: 12,
      previous_month_cases: 10,
      change_percent: 20,
      top_3_diseases: [observation],
    };
  if (path.startsWith("/api/dashboard/"))
    return [
      {
        ...observation,
        year: 2025,
        month_count: 1,
        season: "Mùa mưa",
        peak_month: 4,
        avg_cases: 12,
        current_cases: 12,
        previous_cases: 10,
        change_percent: 20,
        percentage: 100,
      },
    ];
  if (path === "/api/forecast/accuracy")
    return {
      forecast_period: query?.get("forecast_period") ?? "2025-05",
      overall: { total_predicted: 9, total_actual: 10, total_error: 1, overall_accuracy_percent: 90 },
      details: [{ disease_group: "Nhóm kiểm thử A", predicted_cases: 9, actual_cases: 10, error: 1, accuracy_percent: 90 }],
    };
  if (path === "/api/forecast/job-status") return { status: "idle" };
  if (path === "/api/forecast/data-status")
    return { status: "current", latest_source_period: "2025-04", next_forecast_period: "2025-05" };
  if (path.startsWith("/api/forecast/")) return [forecast];
  if (path === "/api/weather-ai/count/options")
    return {
      model_family: "count_v2",
      age_groups: ["1-5 tuổi", "Dưới 1 tuổi"],
      genders: ["Nam", "Nữ"],
      preview_modes: ["ALL_MODELS", "PARENT_ELIGIBLE"],
    };
  if (path === "/api/areas/provinces")
    return [{ code: "79", name: "Thành phố Hồ Chí Minh" }];
  if (path === "/api/areas/province-regions")
    return [
      {
        province_code: "79",
        province_name: "Hồ Chí Minh",
        mien_code: "south",
        mien: "Miền Nam",
        aliases: ["TP.HCM"],
      },
    ];
  if (path === "/api/areas/recommendations")
    return { recommendations: ["Backend scenario advice"] };
  if (path.startsWith("/api/areas/"))
    return [
      {
        ...observation,
        area_name: "Hồ Chí Minh",
        recent_cases: 12,
        risk_level: "Trung bình",
      },
    ];
  if (path === "/api/medical-knowledge/options")
    return {
      disease_groups: [{ id: "169", name: "Nhóm kiểm thử A" }],
      explanation_factors: [
        {
          type: "WEATHER",
          key: "temperature",
          label_vi: "Nhiệt độ",
          values: [],
        },
        {
          type: "AGE",
          key: "age_group",
          label_vi: "Nhóm tuổi",
          values: ["1-5 tuổi"],
        },
      ],
    };
  if (path === "/api/medical-knowledge/reference-topics/settings") return {paused:false,version:1,schema_ready:true};
  if (path === "/api/medical-knowledge/reference-topics/settings/history") return {events:[]};
  if (path === "/api/medical-knowledge/reference-topics")
    return { items: [topic], total: 1 };
  if (path === "/api/medical-knowledge/reference-topics/9")
    return {
      ...topic,
      documents: [document],
      providers: [
        { provider_id: "WHO", configured: true, enabled: true },
        {
          provider_id: "PUBMED",
          configured: false,
          enabled: true,
          reason_code: "NCBI_EMAIL_REQUIRED",
        },
      ],
      parent_references: [{ source_id: 22 }],
      discovery: null,
    };
  if (path === "/api/import/job-status")
    return { active: false, job: null, last_finished: null };
  if (path.startsWith("/api/import/") && path.endsWith("/status"))
    return { total_rows: 311, total_codes: 311, uploaded_file: null };
  if (path.startsWith("/api/import/"))
    return {
      rows: [{ id: 1, disease_group: "Nhóm kiểm thử A", icd_code: "TEST" }],
      total: 1,
    };
  if (path === "/api/reports/by-month-year")
    return { rows: [{ year: 2025, months: [{ month: 4, case_count: 12 }] }] };
  if (path === "/api/reports/by-age-months")
    return { buckets: [{ age_bucket: "12–24 tháng", rows: [observation] }] };
  throw new Error("Missing Backend test scenario: " + path);
}
export function backend(
  override?: (
    url: URL,
    request: RequestInit,
  ) => Response | Promise<Response> | undefined,
) {
  const fetcher = vi.fn(
    async (input: RequestInfo | URL, request: RequestInit = {}) => {
      const url = new URL(String(input), "http://localhost");
      const result = override?.(url, request);
      if (result) return result;
      if (request.method && request.method !== "GET")
        throw new Error("Unexpected test mutation: " + url.pathname);
      const diseaseView = url.pathname.match(/^\/api\/analytics\/diseases\/(seasonal|age|monthly|gender|trend|areas)$/)?.[1] as DiseaseView | undefined;
      if (diseaseView) return response(url.searchParams.has("codes") ? icdResult(diseaseView, url.searchParams.getAll("codes")) : icdOverview(diseaseView));
      return response(routeScenario(url.pathname, url.searchParams));
    },
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
export function prepareDom() {
  gateway.identify(null);
  localStorage.clear();
  history.replaceState({}, "", "/");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private notify: ResizeObserverCallback) {}
      observe(element: Element) {
        this.notify(
          [
            {
              target: element,
              contentRect: { width: 800, height: 320 },
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value() {
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value() {
      this.removeAttribute("open");
    },
  });
}
export function mount(page = "dashboard", language = "vi") {
  localStorage.setItem("sd_token", "test-credential");
  localStorage.setItem("sd_preferences", JSON.stringify({ language }));
  history.replaceState({}, "", "/?section=" + page);
  return render(<ManagementApplication />);
}

/** Select through the UI; page URLs intentionally cannot seed temporary ICD choices. */
export async function selectIcdCodes(codes: string[], waitForResults = true) {
  for (const code of codes) {
    const trigger = await screen.findByRole("button", { name: /Chọn mã bệnh|Choose ICD codes/ }, { timeout: 5000 });
    if (trigger.getAttribute("aria-expanded") === "false") fireEvent.click(trigger);
    const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const checkbox = await screen.findByRole("checkbox", { name: new RegExp("^" + escaped + " ") });
    if (!(checkbox as HTMLInputElement).checked) fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: /^(Xong|Done)$/ }));
    if (waitForResults) await screen.findByTestId("icd-total");
  }
}

/** Exercise the actual picker controls; never simulate change events on its trigger button. */
export async function pickManualPeriod(label: string, period: string, entry: "text" | "month" = "text") {
  fireEvent.click(screen.getByRole("button", { name: label }));
  const dialog = screen.getByRole("dialog", { name: `${label} · Chọn kỳ` });
  fireEvent.click(within(dialog).getByRole("button", { name: "Chọn tháng thủ công…" }));
  if (entry === "text") fireEvent.click(within(dialog).getByRole("button", { name: "Nhập YYYY-MM" }));
  fireEvent.change(within(dialog).getByLabelText("Tháng/năm"), { target: { value: period } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Áp dụng" }));
}
