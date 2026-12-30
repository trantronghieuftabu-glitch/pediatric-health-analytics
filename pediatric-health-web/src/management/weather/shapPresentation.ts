import { TIER1_FEATURE_DEFINITIONS } from "../../app/components/weather-ai/tier1FeatureDefinitions";
import { exactDecimal, pdfCategory, pdfNumber, pdfText } from "../reporting/pdfLabels";
import { reportWord, type ReportLanguage } from "../reporting/pdfTypes";
import type { ParentCountFactor } from "../../lib/parentCountApi";

const english: Record<string, string> = {
  age_group: "Age group", gender: "Sex", month: "Observation month", season: "Model season",
  day_of_year_sin: "Annual cycle (sine component)", day_of_year_cos: "Annual cycle (cosine component)",
  weather_code: "Most common weather condition", rain_day: "Rain recorded",
  temperature_mean: "Mean temperature", temperature_min: "Minimum temperature", temperature_max: "Maximum temperature",
  humidity_mean: "Mean humidity", humidity_min: "Minimum humidity", humidity_max: "Maximum humidity",
  wind_speed_mean: "Mean wind speed", wind_speed_max: "Maximum wind speed", wind_gust_max: "Maximum wind gust",
  precipitation_sum: "Total precipitation", rain_sum: "Total rainfall", rain_days: "Days with rain", rain_max_daily: "Highest daily rainfall",
};

export function shapFeatureName(feature: string, language: ReportLanguage) {
  const definition = TIER1_FEATURE_DEFINITIONS[feature];
  if (!definition) return reportWord(language, "Yếu tố chưa có tên trình bày", "Unlabelled factor");
  const name = language === "vi" ? definition.descriptionVi : english[feature.replace(/_(?:current|[37]d)$/, "")];
  const window = definition.window === "CURRENT" ? reportWord(language, "ngày bối cảnh", "context day")
    : definition.window === "3D" ? reportWord(language, "3 ngày", "3-day window")
      : definition.window === "7D" ? reportWord(language, "7 ngày", "7-day window") : "";
  return [name, window].filter(Boolean).join(" · ");
}

export function shapFeatureValue(feature: string, value: string | number, language: ReportLanguage) {
  if (typeof value !== "number") return pdfCategory(value, language);
  if (feature === "rain_day_current") {
    if (value === 0) return reportWord(language, "Không ghi nhận mưa", "No rain recorded");
    if (value === 1) return reportWord(language, "Có mưa", "Rain recorded");
  }
  if (feature === "weather_code_current") return pdfText(language, "weatherCode", { code: String(value) });
  const unit = TIER1_FEATURE_DEFINITIONS[feature]?.unit;
  return exactDecimal(value, language) + (unit ? ` ${unit === "ngày" && language === "en" ? "days" : unit}` : "");
}

export function shapDirection(value: string, language: ReportLanguage) {
  switch (value) {
    case "UP": return pdfText(language, "increases");
    case "DOWN": return pdfText(language, "decreases");
    case "MIXED": return pdfText(language, "mixed");
    case "NEUTRAL": return pdfText(language, "zero");
    default: return "—";
  }
}

export function parentShapName(factor: ParentCountFactor, language: ReportLanguage) {
  return pdfText(language, factor.factor_id === "weather" ? "weatherCondition" : factor.factor_id);
}

export function parentShapValue(factor: ParentCountFactor, language: ReportLanguage) {
  const { factor_id: id, display_value: value } = factor;
  if (id === "age" || id === "gender" || id === "calendar") return pdfCategory(value, language);
  if (id === "weather") {
    const code = value.match(/:\s*(\d+)$/)?.[1];
    return code === undefined ? "—" : pdfText(language, "weatherCode", { code });
  }
  // Count V2 sends reference-day, 3-day and 7-day values in this order.
  const measures = value.match(/:\s*(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)\s*(°C|%|km\/h|mm)$/);
  if (!measures) return "—";
  const values = measures.slice(1, 4).map(number => pdfNumber(Number(number), language, 1)).join(" / ") + " " + measures[4];
  return pdfText(language, id === "precipitation" ? "parentWeatherTotal" : "parentWeatherAverage", { values });
}
