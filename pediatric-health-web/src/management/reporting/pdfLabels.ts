import i18n from "i18next";
import { resources } from "../../i18n/resources";
import type { PdfMessage } from "../../i18n/domains/pdf";
import { splitDiseaseLabel } from "../../lib/disease";
import "../../lib/i18n";
import type { ReportLabel, ReportLanguage } from "./pdfTypes";

export function pdfText(language: ReportLanguage, key: PdfMessage, values?: Record<string, string>) {
  return i18n.getFixedT(language, "pdf")(key, values);
}

const sources = {
  encounters: "encounters", forecast: "forecast", evaluation: "forecastEvaluation", weather: "weather",
  parent: "savedParent", policies: "policies", topics: "topics", references: "references", workspace: "workspace",
} as const satisfies Record<string, PdfMessage>;

export function pdfSource(language: ReportLanguage, source: keyof typeof sources) {
  return pdfText(language, sources[source]);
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
  "Count disease policies": "Hiển thị nhóm bệnh cho phụ huynh",
};
const enTitles: Record<string, string> = {
  "Backend local risks": "Locality classifications",
  "Count disease policies": "Parent disease visibility settings",
};

export function pdfTitle(value: string, language: ReportLanguage) {
  return pdfLabel((language === "vi" ? viTitles : enTitles)[value] ?? value, language);
}

const languageTag = { vi: "vi-VN", en: "en-GB" } as const;
const vietnamese = /[À-ÖØ-öø-ÿĂăĐđĨĩŨũƠơƯư\u1ea0-\u1ef9]/u;
const vietnameseWords = /[ĂăĐđĨĩŨũƠơƯư\u1ea0-\u1ef9]|\b(?:viêm|bệnh|nhiễm|nhóm|khác)\b/iu;
const categories = [
  ["Nam", "Male"], ["Nữ", "Female"], ["Khác", "Other"], ["Không rõ", "Unknown"],
  ["Khác / không rõ", "Other / unknown"], ["Không xác định", "Unknown"],
  ["Mùa khô", "Dry season"], ["Mùa mưa", "Rainy season"],
  ["Tăng từ 0 ca", "Increase from zero"], ["Không đủ dữ liệu", "Insufficient data"],
  ["Tăng mạnh", "Sharp increase"], ["Tăng", "Increase"], ["Giảm mạnh", "Sharp decrease"],
  ["Giảm", "Decrease"], ["Ổn định", "Stable"], ["Cao", "High"], ["Trung bình", "Moderate"], ["Thấp", "Low"],
  ["Dưới 1 tuổi", "Under 1 year"], ["Trên 15 tuổi", "Over 15 years"],
  ["Không thể dự đoán", "No forecast"], ["Chưa ghi nhận", "Not recorded"],
  ["Có", "Yes"], ["Không", "No"], ["Mã nhóm", "Group code"],
];
const catalog = Object.fromEntries((["vi", "en"] as const).map(language => {
  const labels = new Map<string, string>();
  const set = (vi: string, en: string) => {
    labels.set(vi, language === "vi" ? vi : en);
    labels.set(en, language === "vi" ? vi : en);
  };
  for (const domain of ["common", "analytics", "reports", "forecast", "weather", "references", "screens"]) {
    for (const [key, vi] of Object.entries(resources.vi[domain])) {
      const en = resources.en[domain][key];
      if (en && !key.includes("{{")) set(vi, en);
    }
  }
  for (const [vi, en] of categories) set(vi, en);
  return [language, labels] as const;
})) as Record<ReportLanguage, Map<string, string>>;

export function pdfLabel(value: string, language: ReportLanguage): string {
  const text = value.trim();
  if (text === "Nhóm bệnh / Disease group") return pdfText(language, "diseaseGroup");
  if (text === "Lượt bệnh viện / Encounters") return language === "vi" ? "Lượt khám" : "Encounters";
  if (language === "vi") {
    if (text === "Top nhóm bệnh") return "Số nhóm bệnh đứng đầu";
    if (/^Top \d+$/.test(text)) return text.slice(4);
    if (/^Lượt trong Top \d+$/.test(text)) return text.replace("Top ", "") + " mục đứng đầu";
  }
  return catalog[language].get(text) ?? text;
}

export function pdfNumber(value: number, language: ReportLanguage, maximumFractionDigits = 2) {
  return new Intl.NumberFormat(languageTag[language], { maximumFractionDigits }).format(value);
}

export function pdfDate(value: Date | string, language: ReportLanguage) {
  const period = typeof value === "string" && value.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (period && language === "vi") return `${period[2]}/${period[1]}`;
  const date = value instanceof Date ? value : new Date(period ? `${value}-01T00:00:00Z` : value);
  if (!Number.isFinite(date.getTime())) return typeof value === "string" ? value : "—";
  return new Intl.DateTimeFormat(languageTag[language], period
    ? { month: "short", year: "numeric", timeZone: "UTC" }
    : { day: "2-digit", month: language === "vi" ? "2-digit" : "short", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" }).format(date);
}

export function exactDecimal(value: number, language: ReportLanguage) {
  const parts = String(value);
  return language === "vi" ? parts.replace(".", ",") : parts;
}

export function isPdfIdentifierKey(key: string) {
  return /(^|_)(id|code|version|rank|year|month)$/.test(key) ||
    ["display_order", "period", "forecast_period"].includes(key);
}

export function pdfEstimatedCount(value: number, language: ReportLanguage) {
  if (!Number.isFinite(value)) return "—";
  if (value === 0) return "0";
  if (value > 0 && value < 0.001) return `<${pdfNumber(0.001, language, 3)}`;
  if (value < 0 && value > -0.001) return `>${pdfNumber(-0.001, language, 3)}`;
  return pdfNumber(value, language, 3);
}

export type DiseaseIdentity = { icdCode?: string; groupCode?: string };

export function pdfDiseaseName(value: string, language: ReportLanguage, translation?: string, identity?: DiseaseIdentity) {
  const raw = value.trim();
  if (!raw) return "—";
  const pair = splitDiseaseLabel(raw.replace(/\s[–—]\s/g, " - "));
  // The catalogue uses a spaced separator, including names such as "Hen - Asthma".
  const code = /^[A-Z]\d{2}(?:\.\w+)?$/i.test(pair.vi);
  const bilingual = pair.en && !code && /[A-Z]/i.test(pair.en) && !vietnameseWords.test(pair.en);
  if (language === "vi") return bilingual ? pair.vi : raw;
  if (bilingual) return pair.en!;
  if (translation?.trim()) return translation.trim();
  if (!vietnamese.test(raw)) return raw;
  const note = pdfText(language, "unavailableName");
  if (raw.endsWith(`(${note})`)) return raw;
  const icd = code ? pair.vi : identity?.icdCode?.trim();
  if (icd) return `${icd} (${note})`;
  const group = identity?.groupCode?.trim();
  if (group) return `${pdfText(language, "groupCode", { code: group })} (${note})`;
  return `${raw} (${note})`;
}

export function pdfCategory(value: string, language: ReportLanguage) {
  return value.split(" · ").map(part => {
    const label = pdfLabel(part, language);
    if (/^\d{4}-\d{2}(?:-\d{2})?$/.test(label)) return pdfDate(label, language);
    const age = label.match(/^(\d+)\s*[-–]\s*(\d+)\s*(tuổi|years?|tháng|months?)$/i);
    const pair = label.split(/\s[-–—]\s/, 2);
    if (pair[1] && vietnamese.test(pair[0]) && !vietnamese.test(pair[1])) return pdfDiseaseName(label, language);
    if (!age) return label;
    const months = /^(tháng|month)/i.test(age[3]);
    return `${age[1]}–${age[2]} ${months ? (language === "vi" ? "tháng" : "months") : (language === "vi" ? "tuổi" : "years")}`;
  }).join(" · ");
}

export function pdfFilter({ label, value }: ReportLabel, language: ReportLanguage) {
  const translated = pdfLabel(label, language);
  if (/^(Tìm kiếm|Search|Disease filter)$/i.test(label)) return { label: translated, value };
  return { label: translated, value: /^(Nhóm bệnh(?: theo kỳ)?|Disease groups?(?: by period)?|Tập trung nhóm bệnh|Focus disease group)$/i.test(label) && !catalog[language].has(value)
    ? pdfDiseaseName(value, language) : pdfCategory(value, language) };
}

export function pdfChartText(language: ReportLanguage, labels: readonly (readonly [string, string])[]) {
  const exact = new Map<string, string | undefined>();
  for (const [source, translated] of labels) {
    exact.set(source, exact.has(source) && exact.get(source) !== translated ? undefined : translated);
  }
  return (value: string) => {
    const localized = exact.get(value);
    if (localized !== undefined) return localized;
    if (value.endsWith("…")) {
      const matches = [...exact].filter(([source]) => source.startsWith(value.slice(0, -1)));
      const label = matches.length === 1 ? matches[0][1] : undefined;
      if (label !== undefined) {
        return label.length <= value.length ? label : label.slice(0, value.length - 1) + "…";
      }
    }
    return pdfCategory(value, language);
  };
}

export function pdfValue(value: unknown, key: string, language: ReportLanguage, translation?: string, identity?: DiseaseIdentity) {
  if (value == null || value === "" || typeof value === "number" && !Number.isFinite(value)) return "—";
  if (typeof value === "number") {
    if (isPdfIdentifierKey(key)) return String(value);
    if (/(?:percent|percentage|share)$/.test(key)) {
      if (value !== 0 && Math.abs(value) < 0.01) return `${value < 0 ? ">" : "<"}${pdfNumber(value < 0 ? -0.01 : 0.01, language)}%`;
      return `${pdfNumber(value, language)}%`;
    }
    return pdfNumber(value, language);
  }
  if (typeof value === "boolean") return pdfLabel(value ? "Có" : "Không", language);
  if (typeof value !== "string") return "—";
  if (["disease_group", "disease_name"].includes(key)) return pdfDiseaseName(value, language, translation, identity);
  return ["title", "organization", "url", "doi", "pmid", "description"].includes(key) ? value : pdfCategory(value, language);
}
