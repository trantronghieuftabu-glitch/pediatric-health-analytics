import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from "recharts";
import type { DiseaseAnalysis } from "./diseaseApi";
import { numberText } from "./diseaseChartModel";
import { compositionRecords } from "../../interface/chartPolicy";
import { donutColor } from "../../interface/Plot";
import { ChartTooltip, viewportTooltip } from "../../interface/ChartTooltip";
import { useWords } from "../../state/locale";
import { useChartMotion } from "../../theme/AdminTheme";

/** Exact ICDs are disjoint main-diagnosis encounter groups; never a single-code 100% card. */
export function DiseaseComposition({ data }: { data: DiseaseAnalysis }) {
  const { say, language } = useWords();
  const total = data.diseases.reduce((sum, disease) => sum + disease.encounters, 0);
  const motion = useChartMotion(data.diseases.length);
  if (data.diseases.length < 2 || !total) return null;
  if (total !== data.total_encounters) return <p role="alert">{say("Tổng chưa khớp. Hãy tải lại.", "Totals do not match. Reload.")}</p>;
  const top = data.top_limit ?? 5;
  const other = say(`Khác trong Top ${top}`, `Other within Top ${top}`);
  const slices = compositionRecords(data.diseases.map(d => ({ label: d.icd_code, value: d.encounters, title: d.disease_name })), "value", other);
  const rows = slices.map((row, index) => ({ name: String(row.label), value: Number(row.value), fill: donutColor(row, index),
    title: String(row.title || (row.other ? say("Các mã còn lại trong Top", "Remaining ranked codes") : say("Chưa xác định", "Unspecified"))) }));
  const title = say(data.mode === "overview" ? `Cơ cấu trong Top ${top}` : "Cơ cấu lượt theo mã bệnh", data.mode === "overview" ? `Composition within Top ${top}` : "Encounter composition by ICD");
  return <aside className="mc-icd-composition" aria-label={title}>
    <h3>{title}</h3>
    <div className="mc-icd-composition-ring"><ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <PieChart><Pie data={rows} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="88%" paddingAngle={2} stroke="var(--mc-surface)" strokeWidth={2} {...motion}>
        {rows.map(row => <Cell key={row.name} fill={row.fill} />)}
      </Pie><Tooltip {...viewportTooltip} content={({ active, payload, coordinate }) => {
        const entry = payload?.[0];
        if (!active || !entry) return null;
        const count = Number(entry.value);
        return <ChartTooltip coordinate={coordinate} title={String(entry.name)} rows={[
          { label: say("Số lượt", "Encounters"), value: numberText(count, language), color: entry.payload?.fill },
          { label: say("Tỷ trọng", "Share"), value: numberText(count / total * 100, language) + "%" },
        ]} />;
      }} /></PieChart>
    </ResponsiveContainer><span><b>{numberText(total, language)}</b><small>{say("lượt", "encounters")}</small></span></div>
    <ul>{rows.map(row => <li key={row.name}><i style={{ background: row.fill }} /><div><b>{row.name}</b><span title={row.title}>{row.title}</span></div>
      <div><b>{numberText(row.value, language)}</b><small>{numberText(row.value / total * 100, language)}%</small></div></li>)}</ul>
  </aside>;
}
