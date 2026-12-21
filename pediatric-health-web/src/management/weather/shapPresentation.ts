import { TIER1_FEATURE_DEFINITIONS } from "../../app/components/weather-ai/tier1FeatureDefinitions";
import { exactDecimal } from "../reporting/pdfLabels";
import { reportWord, type ReportLanguage } from "../reporting/pdfTypes";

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
  if (typeof value !== "number") {
    if (language === "vi") return value;
    return ({ Nam: "Male", "Nữ": "Female", "Khác": "Other", "Không rõ": "Unknown",
      "Mùa mưa": "Rainy season", "Mùa khô": "Dry season", "Dưới 1 tuổi": "Under 1 year", "Trên 15 tuổi": "Over 15 years" } as Record<string, string>)[value]
      ?? value.replace(/ tuổi$/, " years");
  }
  if (feature === "rain_day_current") {
    if (value === 0) return reportWord(language, "Không ghi nhận mưa", "No rain recorded");
    if (value === 1) return reportWord(language, "Có mưa", "Rain recorded");
  }
  const unit = TIER1_FEATURE_DEFINITIONS[feature]?.unit;
  return exactDecimal(value, language) + (unit ? ` ${unit === "ngày" && language === "en" ? "days" : unit}` : "");
}

export function shapDirection(value: string, language: ReportLanguage) {
  switch (value) {
    case "UP": return reportWord(language, "Tăng dự đoán", "Increases the estimate");
    case "DOWN": return reportWord(language, "Giảm dự đoán", "Decreases the estimate");
    case "MIXED": return reportWord(language, "Ảnh hưởng kết hợp", "Mixed contribution");
    default: return reportWord(language, "Bằng 0", "Zero");
  }
}
