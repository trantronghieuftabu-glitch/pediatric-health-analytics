import { useSavedState, stateRules as rules } from "../state/screenState";
import type { Row } from "../network/client";
import { CategoryLegend } from "../interface/CategoryLegend";
import { Plot, chartLabel, donutColor } from "../interface/Plot";
import { useWords } from "../state/locale";
import { compositionRecords } from "../interface/chartPolicy";

/** Include the unlisted encounters so a Top K donut never represents the whole month incorrectly. */
export function wholeMonthCounts(rows: Row[], remainderLabel: string): Row[] | undefined {
  if (!rows.length || rows[0].total_cases_in_month == null) return undefined;
  const total = Number(rows[0].total_cases_in_month);
  if (!Number.isFinite(total) || total <= 0) return undefined;
  if (rows.some((row) => row.case_count == null || row.total_cases_in_month == null ||
    Number(row.total_cases_in_month) !== total || !Number.isFinite(Number(row.case_count)) || Number(row.case_count) < 0)) return undefined;
  const listed = rows.reduce((sum, row) => sum + Number(row.case_count), 0);
  if (listed > total) return undefined;
  const result: Row[] = rows.map((row) => ({ ...row, label: row.disease_group }));
  if (listed < total) result.push({
    label: remainderLabel,
    case_count: total - listed,
    percentage: (total - listed) / total * 100,
    total_cases_in_month: total,
    other: true,
  });
  return result;
}

export function WholeMonthComposition({ records }: { records: Row[] }) {
  const { say, language } = useWords();
  const [view, setView] = useSavedState("month-composition-view", "bars", rules.oneOf(["bars","donut"]));
  const complete = wholeMonthCounts(records, say("Các nhóm còn lại", "Other groups"));
  const showDonut = view === "donut" && complete;
  const slices = complete && compositionRecords(complete, "case_count", say("Khác (các nhóm còn lại)", "Other groups (combined)"));
  return <div className="mc-chart-display">
    <div className="mc-chart-viewbar">
      <label className="mc-chart-choice">
        <span className="mc-sr">{say("Kiểu biểu đồ", "Chart type")} · {say("Tỷ trọng tháng", "Monthly composition")}</span>
        <select value={showDonut ? "donut" : "bars"} onChange={(event) => setView(event.target.value)}>
          <option value="bars">{say("Thanh tỷ trọng", "Percentage bars")}</option>
          <option value="donut" disabled={!complete}>{say("Biểu đồ tròn", "Donut")}</option>
        </select>
      </label>
    </div>
    {showDonut ? <>
      <Plot stateKey="WholeMonthComposition-Plot-0" categoryKind="disease" title="Monthly composition" mode="donut" scopeIsFinal showLegend={false} records={complete}
        dimensions={[{ key: "case_count", label: say("Lượt bệnh viện", "Hospital encounters") }]} />
      <CategoryLegend records={slices!} valueKey="percentage" unit="%" label={say("Tỷ trọng các nhóm bệnh", "Disease group shares")}
        formatLabel={(value) => chartLabel(value, language)} color={(_, index) => donutColor(slices![index], index)} />
    </> : <Plot stateKey="WholeMonthComposition-Plot-1" categoryKind="disease" title="Monthly composition" mode="bar" scopeIsFinal horizontal percentage
      records={records.map((row) => ({ ...row, label: row.disease_group }))}
      dimensions={[{ key: "percentage", label: say("Tỷ trọng", "Share"), unit: "%" }]} />}
    {!complete && records.length > 0 && <p className="mc-muted">{say("Biểu đồ tròn cần tổng lượt của tháng để bao gồm cả các nhóm còn lại.", "The donut requires the monthly total to include unlisted groups.")}</p>}
  </div>;
}
