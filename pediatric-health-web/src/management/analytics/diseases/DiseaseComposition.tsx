import type { DiseaseAnalysis } from "./diseaseApi";
import { numberText } from "./diseaseChartModel";
import { Donut } from "../../interface/Donut";
import { useWords } from "../../state/locale";

/** Exact ICDs are disjoint main-diagnosis encounter groups; never a single-code 100% card. */
export function DiseaseComposition({ data }: { data: DiseaseAnalysis }) {
  const { say, language } = useWords();
  const total = data.diseases.reduce((sum, disease) => sum + disease.encounters, 0);
  if (data.diseases.length < 2 || !total) return null;
  if (total !== data.total_encounters) return <p role="alert">{say("Tổng chưa khớp. Hãy tải lại.", "Totals do not match. Reload.")}</p>;
  const top = data.top_limit ?? 5;
  const title = data.mode === "overview" ? say("Cơ cấu trong Top " + top, "Composition within Top " + top)
    : say("Cơ cấu lượt theo mã bệnh", "Encounter composition by ICD");
  const records = data.diseases.map(disease => ({
    label: disease.icd_code, value: disease.encounters,
    title: disease.disease_name || say("Chưa xác định", "Unspecified"),
  }));
  return <aside className="mc-icd-composition" aria-label={title}>
    <h3>{title}</h3>
    <Donut compact records={records} valueKey="value" title={title} formatLabel={String}
      fields={[{ key: "title", label: say("Tên bệnh", "Disease name") }]}
      center={<span className="mc-donut-center"><b>{numberText(total, language)}</b><small>{say("lượt", "encounters")}</small></span>}
      renderLegend={slices => <ul aria-label={title}>{slices.map(row => <li key={String(row.label)}>
        <i style={{ background: row.fill }} aria-hidden="true" />
        <div><b>{String(row.label)}</b><span title={String(row.title)}>{String(row.title)}</span></div>
        <div><b>{numberText(Number(row.value), language)}</b><small>{numberText(row.share ?? 0, language)}%</small></div>
      </li>)}</ul>} />
  </aside>;
}
