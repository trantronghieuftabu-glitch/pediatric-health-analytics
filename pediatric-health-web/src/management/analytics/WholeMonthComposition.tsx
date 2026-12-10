import { useSavedState, stateRules as rules } from "../state/screenState";
import type { Row } from "../network/client";
import { Plot } from "../interface/Plot";
import { ChartToolbar, ChartTypeChoice } from "../interface/ChartToolbar";
import type { ChartActions } from "../interface/chartTypes";
import { useWords } from "../state/locale";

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
  const { say } = useWords();
  const [view, setView] = useSavedState("month-composition-view", "bars", rules.oneOf(["bars","donut"]));
  const complete = wholeMonthCounts(records, say("Khác (ngoài Top)", "Other (outside Top)"));
  const showDonut = view === "donut" && complete;
  const title = say("Tỷ trọng tháng", "Monthly composition");
  const toolbar = (actions: ChartActions) => <ChartToolbar title={title} actions={actions}>
    <ChartTypeChoice title={title} value={showDonut ? "donut" : "bars"} change={setView} options={[
      { id: "bars", vi: "Thanh tỷ trọng", en: "Percentage bars" },
      { id: "donut", vi: "Biểu đồ tròn", en: "Donut", disabled: !complete },
    ]} />
  </ChartToolbar>;
  return <div className="mc-chart-display">
    {showDonut ? <Plot stateKey="WholeMonthComposition-Plot-0" categoryKind="disease" title="Monthly composition" mode="donut" scopeIsFinal focusFollowsView toolbar={toolbar} records={complete}
      donutLegend={{ valueKey: "percentage", unit: "%", label: say("Tỷ trọng các nhóm bệnh", "Disease group shares") }}
      dimensions={[{ key: "case_count", label: say("Lượt bệnh viện", "Hospital encounters") }]} />
      : <Plot stateKey="WholeMonthComposition-Plot-1" categoryKind="disease" title="Monthly composition" mode="bar" scopeIsFinal horizontal percentage focusFollowsView toolbar={toolbar}
      records={records.map((row) => ({ ...row, label: row.disease_group }))}
      dimensions={[{ key: "percentage", label: say("Tỷ trọng", "Share"), unit: "%" }]} />}
    {!complete && records.length > 0 && <p className="mc-muted">{say("Biểu đồ tròn cần tổng lượt của tháng để bao gồm cả các nhóm còn lại.", "The donut requires the monthly total to include unlisted groups.")}</p>}
  </div>;
}
