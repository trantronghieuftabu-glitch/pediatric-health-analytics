/** Synthetic encounter contracts for isolated UI tests, never production imports. */
import type { Disease, DiseaseAnalysis, DiseaseOptions, DiseaseView } from "../analytics/diseases/diseaseApi";
export const icdOptions: DiseaseOptions = { encounters: 12, codes: 8, first_period: "2025-01", last_period: "2025-03", period_count: 2,
  years: [2025], seasons: ["Mùa khô", "Mùa mưa"], genders: ["Nam", "Nữ"], provinces: [{ code: "01", name: "Tỉnh kiểm thử" }] };
export const icdDiseases: Disease[] = ["G01", "G01*", "A17.0†", "A91", "B02.2", "Q31.5"].map((icd_code, i) => ({
  icd_code, encounters: 2, name_variants: 1, name_status: i === 3 ? "MISSING" : "RECORDED", disease_name: i === 3 ? null : i < 2 ? "Tên bệnh trùng" : `Tên ${icd_code}`,
}));
export function icdResult(view: DiseaseView = "trend", codes = ["G01"]): DiseaseAnalysis {
  return { view, total_encounters: codes.length * 2, observed_periods: ["2025-01", "2025-03"],
    diseases: codes.map(icd_code => ({ ...(icdDiseases.find(d => d.icd_code === icd_code) || icdDiseases[0]), icd_code,
      period_count: 1, missing_month_age: 1, missing_gender: 1, missing_province: 1, missing_period: 0 })),
    rows: codes.flatMap(icd_code => [
      { icd_code, category: view === "age" ? "1-5 tuổi" : view === "gender" ? "Nam" : view === "areas" ? "01" : view === "seasonal" ? "Mùa khô" : "2025-01", encounters: 1, year: 2025, area_name: "Tỉnh kiểm thử" },
      { icd_code, category: view === "monthly" || view === "trend" ? "2025-03" : null, encounters: 1, year: view === "seasonal" ? null : 2025, area_name: null },
    ]),
  };
}

export function icdOverview(view: DiseaseView): DiseaseAnalysis {
  return { ...icdResult(view, ["G01", "G01*", "A17.0†", "A91", "B02.2"]), mode: "overview",
    scope_summary: { total_encounters: 12, disease_count: 8, missing_icd_encounters: 0 } };
}
