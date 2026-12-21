import type { Row } from "../network/client";
const labels: Record<string, [string, string]> = {
  disease_group: ["Nhóm bệnh", "Disease group"], case_count: ["Số lượt", "Encounters"], age_bucket: ["Nhóm tuổi", "Age group"], age_group: ["Nhóm tuổi", "Age group"],
  period: ["Kỳ dữ liệu", "Period"], year: ["Năm", "Year"], month: ["Tháng", "Month"], season: ["Mùa", "Season"],
  forecast_period: ["Kỳ dự báo", "Forecast period"], predicted_cases: ["Số lượt dự báo", "Forecast encounters"], previous_cases: ["Số lượt kỳ trước", "Previous encounters"],
  change_percent: ["Thay đổi (%)", "Change (%)"], trend: ["Xu hướng", "Trend"], risk_level: ["Phân loại", "Classification"], total_cases: ["Tổng số lượt", "Total encounters"],
  male_cases: ["Số lượt nam", "Male encounters"], female_cases: ["Số lượt nữ", "Female encounters"], other_cases: ["Khác / chưa rõ", "Other / unknown"], percentage: ["Tỷ trọng (%)", "Share (%)"],
  min_month_age: ["Từ tháng tuổi", "Minimum age in months"], max_month_age: ["Đến tháng tuổi", "Maximum age in months"],
  observed_months: ["Tháng có dữ liệu trong phạm vi", "Observed months in range"], missing_months: ["Tháng chưa có dữ liệu", "Unobserved months"],
};
export function reportColumnLabel(key: string, language: "vi" | "en") {
  return labels[key]?.[language === "vi" ? 0 : 1] || key.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
}
export function printableReportColumns(keys: string[]) {
  return keys.filter(key => Object.hasOwn(labels, key));
}
export function reportSummary(rows: Row[]) {
  const observed = rows.filter((row) => typeof row.case_count === "number" && Number.isFinite(row.case_count));
  const total = observed.length ? observed.reduce((sum, row) => sum + Number(row.case_count), 0) : undefined;
  const groups = new Set(rows.map((row) => row.disease_group).filter((value) => typeof value === "string" && value));
  const periods = [...new Set(rows.filter((row) => !("case_count" in row) || typeof row.case_count === "number").map((row) => row.period ?? row.forecast_period ?? row.year).filter((value) => value != null).map(String))].sort();
  const missing = rows.reduce((sum, row) => sum + (typeof row.missing_months === "number" ? row.missing_months : "case_count" in row && row.case_count == null ? 1 : 0), 0);
  return { total, missing, observed: observed.length, groups: groups.size || undefined, range: periods.length ? `${periods[0]}${periods.length > 1 ? ` – ${periods.at(-1)}` : ""}` : undefined };
}
