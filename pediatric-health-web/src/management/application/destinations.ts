import { can, PARENT_DISEASE_ELIGIBILITY, PARENT_DISEASE_REFERENCES, type Operator } from "../security/authority";
export const destinations = [
  ["dashboard", "Tổng quan", "Overview", "feature.dashboard", 0],
  [
    "seasonal",
    "Phân tích theo mùa",
    "Seasonal analysis",
    "feature.seasonal",
    1,
  ],
  [
    "age-analysis",
    "Phân tích độ tuổi",
    "Age analysis",
    "feature.age_analysis",
    1,
  ],
  [
    "monthly-disease-analysis",
    "Nhóm bệnh theo tháng",
    "Monthly diseases",
    "feature.monthly_disease",
    1,
  ],
  [
    "gender-analysis",
    "Phân tích giới tính",
    "Gender analysis",
    "feature.gender_analysis",
    1,
  ],
  [
    "disease-trend-analysis",
    "Xu hướng nhóm bệnh",
    "Disease trends",
    "feature.disease_trend",
    1,
  ],
  ["areas", "Khu vực", "Areas", "feature.areas", 1],
  ["icd-seasonal", "Bệnh cụ thể theo mùa", "Specific diseases by season", "feature.disease_analytics", 2],
  ["icd-age", "Bệnh cụ thể theo độ tuổi", "Specific diseases by age", "feature.disease_analytics", 2],
  ["icd-monthly", "Bệnh cụ thể theo tháng", "Specific diseases by month", "feature.disease_analytics", 2],
  ["icd-gender", "Bệnh cụ thể theo giới tính", "Specific diseases by gender", "feature.disease_analytics", 2],
  ["icd-trend", "Xu hướng bệnh cụ thể", "Specific disease trends", "feature.disease_analytics", 2],
  ["icd-areas", "Bệnh cụ thể theo khu vực", "Specific diseases by area", "feature.disease_analytics", 2],
  ["forecast", "Dự báo số ca bệnh", "Hospital Forecast", "feature.forecast", 3],
  ["weather-risk", "AI thời tiết", "Weather AI", "feature.weather_risk", 3],
  [
    "parent-disease-eligibility",
    "Nhóm bệnh cho phụ huynh",
    "Parent disease groups",
    PARENT_DISEASE_ELIGIBILITY,
    3,
  ],
  ["medical-knowledge", "Tài liệu y khoa", "Medical documents", "feature.medical_references", 3],
  ["parent-disease-references", "Tài liệu tham khảo theo nhóm bệnh", "Disease group references", PARENT_DISEASE_REFERENCES, 3],
  ["data-import", "Nhập dữ liệu", "Data import", "feature.data_import", 4],
  ["reports", "Báo cáo", "Reports", "feature.reports", 4],
  ["users", "Phân quyền", "Accounts and permissions", "ADMIN", 4],
  ["notifications", "Thông báo", "Notifications", "", -1],
  ["settings", "Cài đặt", "Settings", "", -1],
  ["account", "Tài khoản", "Account", "", -1],
] as const;
export type Destination = (typeof destinations)[number];
export type DestinationId = Destination[0];
export const groups = [
  ["Tổng quan", "Overview"],
  ["Phân tích nhóm bệnh", "Disease group analysis"],
  ["Phân tích bệnh cụ thể", "Specific disease analysis"],
  ["Mô hình & kiến thức", "Models & knowledge"],
  ["Vận hành", "Operations"],
];
export function fromLocation() {
  const query = new URLSearchParams(location.search);
  const value = query.get("section");
  if (!value) return null;
  if (value === "settings" && query.get("settingsTab") === "users")
    return "users";
  const aliases: Record<string, DestinationId> = {
    permissions: "users",
    "parent-disease-visibility": "parent-disease-eligibility",
    "weather-parent-diseases": "parent-disease-eligibility",
    "parent-eligibility": "parent-disease-eligibility",
    "weather-ai-parent-eligibility": "parent-disease-eligibility",
    "weather-count-preview": "weather-risk",
    "weather-ai-count-preview": "weather-risk",
    "count-preview": "weather-risk",
    "reference-documents": "medical-knowledge",
  };
  return aliases[value] || value;
}
export function locationFor(page: DestinationId) {
  return page === "users"
    ? "/?section=settings&settingsTab=users"
    : "/?section=" + encodeURIComponent(page);
}
export const permittedDestinations = (operator: Operator) =>
  destinations.filter((page) => can(operator, page[3]));
