import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import type { Row } from "../network/client";
import { useWords } from "../state/locale";
import { useChartMotion } from "../theme/AdminTheme";
import { CategoryLegend } from "../interface/CategoryLegend";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { ChartTooltip, viewportTooltip } from "../interface/ChartTooltip";
import { Empty, Failure } from "../interface/Elements";
import { chartLabel, donutColor } from "../interface/Plot";
import { RecordGrid } from "../interface/RecordGrid";

export function areaDiseaseComposition(records: Row[]) {
  if (records.some(row => typeof row.case_count !== "number" || !Number.isSafeInteger(row.case_count) || row.case_count < 0))
    return null;
  const total = records.reduce((sum, row) => sum + Number(row.case_count), 0);
  if (!Number.isSafeInteger(total)) return null;
  const details = records.map((row, index) => ({
    id: `group-${index}`, label: String(row.disease_group ?? "Không rõ"),
    case_count: Number(row.case_count), percentage: total ? Number(row.case_count) / total * 100 : null,
    other: false,
  })).sort((a, b) => b.case_count - a.case_count || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  const positive = details.filter(row => row.case_count > 0);
  // Consolidate only the visual tail, leaving each ranked group in the details.
  const slices = positive.length > 7 ? [...positive.slice(0, 6), {
    id: "other", label: "Khác", other: true,
    case_count: positive.slice(6).reduce((sum, row) => sum + row.case_count, 0),
    percentage: positive.slice(6).reduce((sum, row) => sum + row.case_count, 0) / total * 100,
  }] : positive;
  return { total, details, slices };
}

export function AreaDiseaseTooltip({ active, payload, coordinate }: any) {
  const { say, language } = useWords();
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  const number = (value: number) => value.toLocaleString(language === "vi" ? "vi-VN" : "en", { maximumFractionDigits: 1 });
  return <ChartTooltip coordinate={coordinate} title={chartLabel(row.label, language)} rows={[
    { label: say("Số lượt", "Encounters"), value: number(row.case_count), color: row.fill },
    { label: say("Tỷ lệ", "Share"), value: number(row.percentage) + "%" },
  ]} />;
}

export function AreaDiseasePie({ records, top }: { records: Row[]; top?: number }) {
  const { say, language } = useWords();
  const motion = useChartMotion(Math.min(records.length, 7));
  const model = areaDiseaseComposition(records);
  if (!model) return <Failure error={new Error(say("Số lượt nhóm bệnh chưa hợp lệ để tính tỷ trọng.", "Disease counts are invalid for a composition."))} />;
  const title = say("Nhóm bệnh nổi bật theo địa phương", "Regional disease distribution");
  const slices = model.slices.map(row => ({ ...row,
    label: row.other ? top ? say(`Khác trong Top ${top}`, `Other within Top ${top}`) : say("Khác (các nhóm còn lại)", "Other disease groups") : row.label }));
  return <div className="mc-area-disease-pie">
    <p className="mc-muted">{say("Tỷ trọng trong tổng lượt của các nhóm bệnh được liệt kê ở phạm vi đang chọn.", "Share of encounters within the listed disease groups in the selected scope.")}</p>
    {model.total > 0 ? <>
      <figure className="mc-area-pie-figure" aria-label={title} aria-roledescription={say("Biểu đồ donut", "Donut chart")}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <PieChart>
            <Pie data={slices} dataKey="case_count" nameKey="label" innerRadius="52%" outerRadius="86%"
              startAngle={90} endAngle={-270} paddingAngle={3}
              stroke="var(--mc-surface)" strokeWidth={2} {...motion}>
              {slices.map((row, index) => <Cell key={row.id} fill={donutColor(row, index)} />)}
            </Pie>
            <Tooltip {...viewportTooltip} content={<AreaDiseaseTooltip />} />
          </PieChart>
        </ResponsiveContainer>
      </figure>
      <CategoryLegend records={slices} valueKey="case_count" label={title}
        formatLabel={label => chartLabel(label, language)} color={(_, index) => donutColor(slices[index], index)}
        unit={say(" lượt", " encounters")} />
      {model.slices.some(row => row.other) && <p className="mc-muted">{say("Hiển thị 6 nhóm đầu; các nhóm còn lại được gộp thành Khác. Bảng số liệu vẫn giữ đầy đủ từng nhóm.", "The leading 6 groups are shown; the rest are combined as Other. The data table retains every group.")}</p>}
    </> : <Empty>{say("Chưa có lượt bệnh để tính tỷ trọng.", "No encounters are available for a composition.")}</Empty>}
    {model.details.length > 0 && <ChartDataDetails stateKey="area-disease-pie-details" title={title}>
      <RecordGrid stateKey="area-disease-pie-records" title={title}
        records={model.details.map(row => ({ ...row, percentage: row.percentage == null ? null : Math.round(row.percentage * 10) / 10 }))}
        columns={[{ key: "label", label: say("Nhóm bệnh", "Disease group") },
          { key: "case_count", label: say("Số lượt", "Encounters") },
          { key: "percentage", label: say("Tỷ lệ (%)", "Share (%)") }]} />
    </ChartDataDetails>}
  </div>;
}
