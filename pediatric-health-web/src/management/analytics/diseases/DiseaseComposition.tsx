import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from "recharts";
import type { DiseaseAnalysis } from "./diseaseApi";
import { diseaseColors, numberText } from "./diseaseChartModel";
import { useWords } from "../../state/locale";
import { useChartMotion } from "../../theme/AdminTheme";

/** Exact ICDs are disjoint main-diagnosis encounter groups; never a single-code 100% card. */
export function DiseaseComposition({ data }: { data: DiseaseAnalysis }) {
  const { say, language } = useWords();
  const total = data.diseases.reduce((sum, disease) => sum + disease.encounters, 0);
  const motion = useChartMotion(data.diseases.length);
  if (data.diseases.length < 2 || !total) return null;
  if (total !== data.total_encounters) return <p role="alert">{say("Tổng chưa khớp. Hãy tải lại.", "Totals do not match. Reload.")}</p>;
  const colors = diseaseColors(data.diseases.map(d => d.icd_code));
  const rows = data.diseases.map(d => ({ name: d.icd_code, value: d.encounters, fill: colors.get(d.icd_code), title: d.disease_name || say("Chưa xác định", "Unspecified") }));
  const title = say(data.mode === "overview" ? "Cơ cấu trong Top 5" : "Cơ cấu lượt theo mã bệnh", data.mode === "overview" ? "Composition within Top 5" : "Encounter composition by ICD");
  return <aside className="mc-icd-composition" aria-label={title}>
    <h3>{title}</h3>
    <div className="mc-icd-composition-ring"><ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <PieChart><Pie data={rows} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="88%" stroke="var(--mc-surface)" strokeWidth={2} {...motion}>
        {rows.map(row => <Cell key={row.name} fill={row.fill} />)}
      </Pie><Tooltip content={({ active, payload }) => active && payload?.length ? <div className="mc-disease-tooltip"><strong>{String(payload[0].name)}</strong>
        <span>{numberText(Number(payload[0].value), language)} {say("lượt", "encounters")} · {numberText(Number(payload[0].value) / total * 100, language)}%</span></div> : null} /></PieChart>
    </ResponsiveContainer><span><b>{numberText(total, language)}</b><small>{say("lượt", "encounters")}</small></span></div>
    <ul>{rows.map(row => <li key={row.name}><i style={{ background: row.fill }} /><div><b>{row.name}</b><span title={row.title}>{row.title}</span></div>
      <div><b>{numberText(row.value, language)}</b><small>{numberText(row.value / total * 100, language)}%</small></div></li>)}</ul>
  </aside>;
}
