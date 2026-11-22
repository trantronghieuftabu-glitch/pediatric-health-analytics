import { ApiFailure, gateway, type Row } from "../../network/client";
import { stateRules as rules } from "../../state/screenState";
export type DiseaseView = "seasonal" | "age" | "monthly" | "gender" | "trend" | "areas";
export interface Disease extends Row {
  icd_code: string; disease_name: string | null; name_status: "RECORDED" | "MISSING" | "VARIES";
  name_variants: number; encounters: number;
}
export interface DiseaseOptions {
  encounters: number; codes: number; first_period: string | null; last_period: string | null; period_count: number;
  years: number[]; seasons: string[]; genders: string[]; provinces: { code: string; name: string | null }[];
}
export interface DiseaseRow extends Row { icd_code: string; category: string | null; year?: number | null; area_name?: string | null; encounters: number }
export interface DiseaseAnalysis {
  view: DiseaseView; total_encounters: number; observed_periods: string[];
  mode?: "overview" | "selected";
  scope_summary?: { total_encounters: number; disease_count: number; missing_icd_encounters: number } | null;
  diseases: (Disease & { period_count: number; missing_month_age: number; missing_gender: number; missing_province: number; missing_period: number })[];
  rows: DiseaseRow[];
}
/** Keep technical/network details out of the disease screen's user-facing errors. */
export function diseaseReadError(error: unknown) {
  if (!error) return undefined;
  if (error instanceof Error && /timed out|quá thời gian/i.test(error.message)) return new Error("Tải thống kê quá lâu. Vui lòng thử lại.");
  if (error instanceof ApiFailure) {
    if (error.status === 401) return new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
    if (error.status === 403) return new Error("Tài khoản chưa có quyền xem phân tích này.");
    if (error.status >= 500) return new Error("Máy chủ chưa tải được thống kê. Vui lòng thử lại.");
    if (/[À-ỹ]/u.test(error.message)) return new Error(error.message);
    return new Error("Bộ lọc chưa hợp lệ hoặc mã bệnh không còn trong dữ liệu. Vui lòng kiểm tra lại.");
  }
  if (error instanceof TypeError || error instanceof Error && /fetch|network/i.test(error.message)) return new Error("Không kết nối được máy chủ. Vui lòng thử lại.");
  return new Error("Không tải được thống kê. Vui lòng thử lại.");
}
export interface DiseaseSelection {
  codes: string[]; from: string; to: string; year: string; season: string; min: string; max: string;
  includeUnknown: boolean; gender: string; province: string;
}
export const emptySelection: DiseaseSelection = { codes: [], from: "", to: "", year: "", season: "", min: "", max: "", includeUnknown: true, gender: "", province: "" };
export function isDiseaseSelection(value: unknown): value is DiseaseSelection {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).every(key => Object.hasOwn(emptySelection, key)) && rules.strings(5,50)(v.codes) && v.codes.every(code => !!code && code === code.trim())
    && rules.period(v.from) && rules.period(v.to) && (!v.from || !v.to || v.from <= v.to)
    && rules.year(v.year) && rules.text(50)(v.season) && rules.text(50)(v.gender) && rules.text(20)(v.province)
    && rules.age(v.min) && rules.age(v.max) && (!v.min || !v.max || Number(v.min) <= Number(v.max)) && rules.boolean(v.includeUnknown);
}
export const diseaseRoot = "/api/analytics/diseases";
export const diseaseOptions = (signal: AbortSignal) => gateway.send<DiseaseOptions>(diseaseRoot + "/options", { signal });
export const diseaseCatalogue = (search: string, offset: number, signal: AbortSignal) =>
  gateway.send<{ items: Disease[]; total: number }>(diseaseRoot, { query: { search, offset, limit: 25 }, signal });
export function diseaseAnalysis(view: DiseaseView, selection: DiseaseSelection, signal: AbortSignal) {
  const q = new URLSearchParams();
  selection.codes.forEach(code => q.append("codes", code));
  for (const [key, value] of Object.entries({ from_period: selection.from, to_period: selection.to,
    year: selection.year, season: selection.season, min_month_age: selection.min, max_month_age: selection.max,
    gender: selection.gender, province: selection.province === "__unknown" ? "" : selection.province })) if (value) q.set(key, value);
  if (selection.province === "__unknown") q.set("unknown_province", "true");
  q.set("include_unknown_age", String(selection.includeUnknown));
  return gateway.send<DiseaseAnalysis>(`${diseaseRoot}/${view}?${q}`, { signal });
}

/** Existing unfiltered ICD API returns coverage of all source records, not just its Top 5. */
export async function diseasePeriods(signal: AbortSignal): Promise<string[]> {
  const source = await diseaseAnalysis("monthly", emptySelection, signal);
  if (!Array.isArray(source.observed_periods) || source.observed_periods.some(period => typeof period !== "string")) {
    throw new Error("Danh sách kỳ dữ liệu chưa hợp lệ.");
  }
  return source.observed_periods;
}

/** Series use safe field keys: dotted ICD codes are identifiers, not Recharts paths. */
export function diseaseChart(data: DiseaseAnalysis, unknown: string) {
  const codeKeys = new Map(data.diseases.map((d, index) => [d.icd_code, `d${index}`]));
  const rows = new Map<string, Row>();
  const time = data.view === "trend" || data.view === "monthly";
  const observed = new Set(data.observed_periods);
  if (time && observed.size) {
    const ordinal = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5)) - 1;
    const periods = [...observed].filter(s => /^\d{4}-(0[1-9]|1[0-2])$/.test(s)).sort();
    if (periods.length) for (let i = ordinal(periods[0]); i <= ordinal(periods.at(-1)!); i++) {
      const label = `${Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, "0")}`;
      rows.set(label, Object.assign({ label }, ...[...codeKeys.values()].map(key => ({ [key]: observed.has(label) ? 0 : null }))));
    }
  }
  for (const row of data.rows) {
    // Undated encounters remain in the KPI/detail table, never at a guessed date.
    if (time && !/^\d{4}-(0[1-9]|1[0-2])$/.test(row.category || "")) continue;
    const label = data.view === "seasonal" ? `${row.year ?? unknown} · ${row.category || unknown}`
      : data.view === "areas" ? row.category ? `${row.category} · ${row.area_name || unknown}` : unknown
      : row.category || unknown;
    const existing = rows.get(label) || Object.assign({ label }, ...[...codeKeys.values()].map(key => ({ [key]: 0 })));
    const key = codeKeys.get(row.icd_code)!;
    existing[key] = Number(existing[key] ?? 0) + row.encounters;
    rows.set(label, existing);
  }
  return [...rows.values()];
}
