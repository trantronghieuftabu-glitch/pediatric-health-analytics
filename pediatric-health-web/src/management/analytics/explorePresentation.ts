import type { Row } from "../network/client";
import type { Column } from "../interface/RecordGrid";
import type { PlotProps } from "../interface/chartTypes";
import { createElement } from "react";
import { splitDiseaseLabel } from "../../lib/disease";

type Say = (vi: string, en: string) => string;

export function explorationColumns(say: Say, kind: "groups" | "icd", view: string, language: "vi" | "en" = "vi"): Column<Row>[] {
  const diseaseName = (value: unknown) => {
    const raw = String(value ?? "");
    if (!raw) return "";
    const label = splitDiseaseLabel(raw);
    return language === "en" ? label.en || label.vi : label.vi || label.en || raw;
  };
  const diseaseColumn = (key: "disease_group" | "disease_name", label: string): Column<Row> => ({
    key,
    label,
    render: row => createElement("span", {
      title: String(row[key] ?? ""),
      "data-source-label": String(row[key] ?? ""),
    }, diseaseName(row[key])),
  });
  const columns: Column<Row>[] = kind === "groups" ? [diseaseColumn("disease_group", say("Nhóm bệnh", "Disease group"))]
    : [
      { key: "icd_code", label: "ICD" },
      diseaseColumn("disease_name", say("Tên bệnh đã lưu", "Recorded disease name")),
    ];
  columns.push({ key: "case_count", label: view === "monthly" && kind === "groups"
    ? say("Lượt tháng hiện tại", "Current-month encounters") : say("Tổng lượt", "Total encounters") });
  if (view === "seasonal") columns.push(
    { key: "dry_cases", label: say("Mùa khô (lượt)", "Dry season (encounters)") },
    { key: "rainy_cases", label: say("Mùa mưa (lượt)", "Rainy season (encounters)") },
    ...(kind === "icd" ? [{ key: "other_cases", label: say("Chưa rõ mùa (lượt)", "Unknown season (encounters)") }] : []),
  );
  if (view === "monthly") columns.push(
    ...(kind === "icd" ? [{ key: "current_cases", label: say("Lượt tháng hiện tại", "Current-month encounters") }] : []),
    { key: "previous_cases", label: say("Lượt tháng trước", "Previous-month encounters") },
  );
  if (view === "gender") columns.push(
    { key: "male_cases", label: say("Nam (lượt)", "Male (encounters)") },
    { key: "female_cases", label: say("Nữ (lượt)", "Female (encounters)") },
    { key: "other_cases", label: say("Khác hoặc chưa rõ (lượt)", "Other or unknown (encounters)") },
    { key: "male_percent", label: say("Nam (%)", "Male (%)") },
    { key: "female_percent", label: say("Nữ (%)", "Female (%)") },
    { key: "other_percent", label: say("Khác hoặc chưa rõ (%)", "Other or unknown (%)") },
  );
  if (view === "trend" || view === "annual") columns.push(
    { key: "period_count", label: say("Kỳ có dữ liệu nguồn", "Observed source periods") },
    { key: "first_cases", label: say("Lượt kỳ đầu", "First-period encounters") },
    { key: "last_cases", label: say("Lượt kỳ cuối", "Last-period encounters") },
  );
  if (["monthly", "trend", "annual"].includes(view)) columns.push(
    { key: "difference", label: say("Chênh lệch (lượt)", "Difference (encounters)") },
    { key: "change_percent", label: say("Thay đổi (%)", "Change (%)") },
  );
  columns.push({ key: "share", label: say("Tỷ trọng phạm vi (%)", "Share of scope (%)") });
  return columns;
}

export function detailPresentation(view: string, kind: "groups" | "icd", details: Row[], say: Say): {
  records: Row[]; columns: Column<Row>[]; categoryKind: PlotProps["categoryKind"];
} {
  const unknown = say("Chưa xác định", "Unspecified");
  const date = { key: "period", label: say("Kỳ", "Period") };
  const count = { key: "case_count", label: say("Lượt", "Encounters") };
  const temporal = ["monthly", "trend", "annual"].includes(view);
  if (temporal) return {
    columns: [date, count, { key: "observed", label: say("Dữ liệu nguồn", "Source coverage"), render: row => row.observed === true
      ? say("Có dữ liệu", "Observed") : row.observed === false ? say("Thiếu kỳ nguồn", "Unobserved period") : unknown }],
    records: details.filter(row => row.period).map(row => ({ ...row, label: view === "annual" ? String(row.period).slice(0, 4) : row.period })),
    categoryKind: view === "annual" ? "year" : "period",
  };
  const category = { key: "category", label: view === "seasonal" ? say("Mùa", "Season") : view === "age"
    ? say("Nhóm tuổi", "Age group") : say("Giới tính đã ghi nhận", "Recorded gender") };
  const counts = new Map<string, number>();
  for (const row of details) {
    const label = view === "seasonal" ? `${row.year ?? unknown} · ${row.category ?? unknown}`
      : view === "areas" ? [row.category, row.area_name].filter(Boolean).join(" · ") || unknown : String(row.category ?? unknown);
    counts.set(label, (counts.get(label) ?? 0) + Number(row.case_count));
  }
  const columns = view === "areas" ? [{ key: "category", label: say("Mã địa phương", "Location code") },
    { key: "area_name", label: say("Tên địa phương", "Location name") }] : [category];
  if (view === "seasonal") columns.unshift({ key: "year", label: say("Năm", "Year") });
  if (view === "age" && kind === "groups") columns.push(date);
  const records = [...counts].map(([label, case_count]) => ({ label, case_count }));
  if (view === "areas") records.sort((a, b) => b.case_count - a.case_count || a.label.localeCompare(b.label, "vi"));
  return { records, columns: [...columns, count], categoryKind: view === "areas" ? "locality" : "item" };
}
