import type { Row } from "../network/client";
import { useRef } from "react";
import { useWords } from "../state/locale";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { Donut } from "../interface/Donut";
import { ChartDisplay, compositionViews, distributionViews, donutView } from "../interface/ChartDisplay";
import { Empty, Failure } from "../interface/Elements";
import { chartLabel } from "../interface/Plot";
import { RecordGrid } from "../interface/RecordGrid";
import { PdfChartExport } from "../reporting/PdfChartExport";

export function areaDiseaseComposition(records: Row[]) {
  if (records.some(row => typeof row.case_count !== "number" || !Number.isSafeInteger(row.case_count) || row.case_count < 0))
    return null;
  const total = records.reduce((sum, row) => sum + Number(row.case_count), 0);
  if (!Number.isSafeInteger(total)) return null;
  const details = records.map((row, index) => ({
    id: "group-" + index, label: String(row.disease_group ?? "Không rõ"),
    case_count: Number(row.case_count), percentage: total ? Number(row.case_count) / total * 100 : null,
  })).sort((a, b) => b.case_count - a.case_count || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  return { total, details };
}

export function AreaDiseasePie({ records, switchable = false }: { records: Row[]; switchable?: boolean }) {
  const { say, language } = useWords();
  const donut = useRef<HTMLDivElement>(null);
  const model = areaDiseaseComposition(records);
  if (!model) return <Failure error={new Error(say("Số lượt nhóm bệnh chưa hợp lệ để tính tỷ trọng.", "Disease counts are invalid for a composition."))} />;
  const title = say("Nhóm bệnh nổi bật theo địa phương", "Regional disease distribution");
  return <div className="mc-area-disease-pie">
    <p className="mc-muted">{say("Tỷ trọng trong tổng lượt của các nhóm bệnh được liệt kê ở phạm vi đang chọn.", "Share of encounters within the listed disease groups in the selected scope.")}</p>
    {model.total > 0 ? switchable ? <ChartDisplay stateKey="area-disease-presentation" title={title} categoryKind="disease" scopeIsFinal
      views={[donutView, compositionViews[0], distributionViews[1], distributionViews[0]]} records={model.details} colorByCategory
      dimensions={[{ key: "case_count", label: say("Lượt", "Encounters"), unit: say(" lượt", " encounters") }]} />
      : <><PdfChartExport root={donut} title={title} identity={[records]}
        description={say("Tỷ trọng trong tổng lượt của các nhóm bệnh được liệt kê.", "Share of encounters among the listed disease groups.")} />
        <div ref={donut}><Donut records={model.details} valueKey="case_count" title={title}
          formatLabel={label => chartLabel(label, language)} unit={say(" lượt", " encounters")} paddingAngle={3} /></div></>
      : <Empty>{say("Chưa có lượt bệnh để tính tỷ trọng.", "No encounters are available for a composition.")}</Empty>}
    {model.details.length > 0 && <ChartDataDetails stateKey="area-disease-pie-details" title={title}>
      <RecordGrid stateKey="area-disease-pie-records" title={title}
        records={model.details.map(row => ({ ...row, percentage: row.percentage == null ? null : Math.round(row.percentage * 10) / 10 }))}
        columns={[{ key: "label", label: say("Nhóm bệnh", "Disease group") },
          { key: "case_count", label: say("Số lượt", "Encounters") },
          { key: "percentage", label: say("Tỷ lệ (%)", "Share (%)") }]} />
    </ChartDataDetails>}
  </div>;
}
