import { reportWord, type ReportLanguage } from "./pdfTypes";

const sources = {
  encounters: ["Hồ sơ lượt khám đã nhập, tổng hợp trong Graduation", "Imported encounters aggregated in Graduation"],
  forecast: ["Kết quả dự báo số lượt khám đã lưu trong Graduation", "Stored hospital encounter forecasts in Graduation"],
  evaluation: ["Dự báo đã lưu và lượt khám đã nhập cùng kỳ đánh giá", "Stored forecasts and imported encounters for the evaluation period"],
  weather: ["Kết quả mô hình AI thời tiết trong Graduation", "Graduation Weather AI model results"],
  parent: ["Kết quả AI thời tiết đã lưu trong phiên tra cứu", "Weather AI results saved for this visit"],
  policies: ["Danh mục nhóm bệnh và cấu hình hiển thị cho phụ huynh", "Disease catalogue and parent visibility settings"],
  topics: ["Danh mục chủ đề và tài liệu y khoa liên kết trong Graduation", "Graduation medical topics and linked literature"],
  references: ["Thư viện tài liệu tham khảo theo nhóm bệnh", "Disease group reference library"],
  workspace: ["Số liệu hiện có trong Graduation", "Data available in Graduation"],
} as const;

export function pdfSource(language: ReportLanguage, source: keyof typeof sources) {
  const [vi, en] = sources[source];
  return reportWord(language, vi, en);
}

export function workspacePdfSource(language: ReportLanguage, permission?: string) {
  switch (permission) {
    case "feature.forecast": return pdfSource(language, "forecast");
    case "feature.weather_risk": return pdfSource(language, "weather");
    case "feature.parent_disease_eligibility": return pdfSource(language, "policies");
    case "feature.medical_references": return pdfSource(language, "topics");
    case "feature.parent_disease_references": return pdfSource(language, "references");
    default: return permission ? pdfSource(language, "encounters") : pdfSource(language, "workspace");
  }
}

// Legacy title strings also serve as chart and table state keys. Translate only their printed labels.
const viTitles: Record<string, string> = {
  "Age groups": "Lượt khám theo nhóm tuổi",
  "Age observations": "Số liệu theo độ tuổi",
  "Backend local risks": "Phân loại theo địa phương",
  "Disease trends": "Xu hướng nhóm bệnh theo kỳ",
  Gender: "Phân bố lượt khám theo giới tính",
  "Monthly change": "Thay đổi số lượt giữa hai tháng",
  "Monthly composition": "Cơ cấu nhóm bệnh trong tháng",
  Periods: "Lượt khám theo kỳ",
  "Regional records": "Số liệu lượt khám theo địa phương",
  "Top groups": "Nhóm bệnh có nhiều lượt khám",
  "Trend observations": "Số liệu xu hướng theo kỳ",
  Years: "Lượt khám theo năm",
  "Year over year": "So sánh giữa các năm",
};
const enTitles: Record<string, string> = {
  "Backend local risks": "Locality classifications",
  "Count disease policies": "Parent disease visibility settings",
};

export function pdfTitle(value: string, language: ReportLanguage) {
  return (language === "vi" ? viTitles : enTitles)[value] ?? value;
}

export function exactDecimal(value: number, language: ReportLanguage) {
  const parts = String(value);
  return language === "vi" ? parts.replace(".", ",") : parts;
}

export function pdfDiseaseName(value: string, language: ReportLanguage) {
  const [vi, en] = value.split(/ - (.+)/s);
  // Only split the stored bilingual convention. Keep ICD labels and ordinary hyphens intact.
  const vietnamese = /[À-ỹ]/u;
  return en && vietnamese.test(vi) && !vietnamese.test(en) ? (language === "vi" ? vi : en).trim() : value;
}
