import { AnalyticsFilterActions, AnalyticsFilterPanel, AnalyticsChartPanel as Card } from "./AnalyticsLayout";
import { useSavedState, useSavedChoiceCheck, stateRules as rules } from "../state/screenState";
import { periodIsValid, type Row } from "../network/client";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { Field, ReadStatus, Empty, Failure } from "../interface/Elements";
import { PeriodPicker } from "../interface/PeriodPicker";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { ChartDisplay, annualViews, timelineViews } from "../interface/ChartDisplay";
import { AnalysisTabs, useAnalysisTab } from "./AnalysisTabs";
import { ExploreData } from "./ExploreData";
import { SearchableMultiSelect } from "../interface/SearchableMultiSelect";
import { SearchableCombobox } from "../interface/SearchableCombobox";
import { useDiseaseGroupChoices } from "../interface/useDiseaseGroupChoices";
import { observations, joinDiseaseSeries } from "./observations";
import { AnalysisSummary, countTotal } from "./AnalysisSummary";
import { chartLimits } from "../interface/chartPolicy";
import { TopChoice } from "./Controls";
const tabs = ["trend", "annual"] as const;
export default function TrendStudy() {
  const { say } = useWords();
  const [active, setActive] = useAnalysisTab(tabs);
  const [selection, setSelection] = useSavedState<string[] | undefined>("groups", undefined, (v): v is string[] | undefined => v === undefined || rules.strings()(v)),
    [from, setFrom] = useSavedState("from", "", rules.period),
    [to, setTo] = useSavedState("to", "", rules.period),
    [top, setTop] = useSavedState("top", 5, rules.oneOf(chartLimits)),
    [month, setMonth] = useSavedState("month", 1, rules.integer(1,12)),
    [focus, setFocus] = useSavedState("focus", "", rules.text(512));
  const catalogue = useRead("trend-catalogue", (signal) =>
    observations("disease-groups", {}, signal),
    true, "/api/dashboard/disease-groups",
  );
  const periods = useRead("trend-periods", signal => observations("periods", {}, signal), true, "/api/dashboard/periods");
  const groupChoices = useDiseaseGroupChoices((catalogue.value ?? []).map(row => ({
    value: String(row.disease_group), label: String(row.disease_group),
  })));
  const auto = selection === undefined;
  const known = new Set(catalogue.value?.map(row => String(row.disease_group)));
  const validSelection = (selection ?? []).every(group => known.has(group));
  useSavedChoiceCheck("groups", !!catalogue.value, validSelection, () => setSelection(selection?.filter(group => known.has(group))));
  const valid =
    (!from || periodIsValid(from)) &&
    (!to || periodIsValid(to)) &&
    (!from || !to || from <= to);
  const trends = useRead(
    ["trends", selection ?? top, from, to],
    async (signal) => {
      if (selection === undefined) {
        const rows = await observations("disease-trend", { start_period: from, end_period: to, limit: top }, signal);
        const grouped = new Map<string, Row[]>();
        for (const row of rows) {
          const name = String(row.disease_group);
          if (!grouped.has(name)) grouped.set(name, []);
          grouped.get(name)!.push(row);
        }
        return Array.from(grouped, ([name, records]) => ({ name, records }));
      }
      const result: { name: string; records: Row[] }[] = [];
      for (let start = 0; start < selection.length; start += 4) {
        const batch = await Promise.all(
          selection.slice(start, start + 4).map(async (name) => {
            const records = await observations(
                "disease-trend",
                { disease_group: name, start_period: from, end_period: to },
                signal,
              );
            return { name, records };
          }),
        );
        result.push(...batch);
      }
      return result;
    },
    active === "trend" && valid && (auto || !!catalogue.value && validSelection && selection.length > 0),
    "/api/dashboard/disease-trend",
  );
  const groups = selection ?? trends.value?.map(group => group.name) ?? [];
  const activeFocus = known.has(focus) ? focus : "";
  const annual = useRead(["trend-annual", activeFocus, month], (signal) =>
    observations("year-over-year", { month, disease_group: activeFocus }, signal),
    active === "annual" && !!catalogue.value, "/api/dashboard/year-over-year",
  );

  const displayed = trends.value || [];
  const trendTitle = say("Xu hướng theo kỳ", "Trends over time");
  const annualTitle = say("So sánh cùng tháng qua các năm", "Same-month comparison across years");
  const counts = [{ key: "case_count", label: say("Lượt", "Encounters") }];
  return <div className="mc-stack mc-trend-study mc-analytics-page">
    <AnalysisTabs tabs={tabs} value={active} change={setActive} label={say("Các góc phân tích xu hướng", "Trend analysis views")}
      titles={{ trend: trendTitle, annual: say("Cùng tháng qua các năm", "Same month across years") }}>
      {active === "trend" ? <>
        <AnalyticsFilterPanel refresh={() => { trends.reload(); periods.reload(); catalogue.reload(); }}
          status={periods.error ? <Failure error={periods.error} retry={periods.reload} /> : undefined} trailing={<>
            {!auto && <button type="button" onClick={() => setSelection(undefined)}>{say("Dùng Top tự động", "Use automatic ranking")}</button>}
            <button type="button" onClick={() => setSelection([])}>{say("Bỏ chọn tất cả", "Clear selection")}</button>
          </>}>
          <ReadStatus data={catalogue}>
            <SearchableMultiSelect label={say("Nhóm bệnh", "Disease groups")}
              searchLabel={say("Tìm nhóm bệnh", "Find disease group")} placeholder={say("Chọn nhóm bệnh", "Choose disease groups")}
              options={groupChoices} value={groups}
              onToggle={(name, checked) => setSelection(checked ? [...groups, name] : groups.filter(group => group !== name))} />
            <PeriodPicker label={say("Từ kỳ", "From period")} value={from} change={setFrom}
              periods={(periods.value || []).map(row => String(row.period))} loading={periods.loading} ready={!!periods.value} />
            <PeriodPicker label={say("Đến kỳ", "Through period")} value={to} change={setTo}
              periods={(periods.value || []).map(row => String(row.period))} loading={periods.loading} ready={!!periods.value} />
            <TopChoice value={top} change={setTop} disabled={!auto} />
          </ReadStatus>
        </AnalyticsFilterPanel>
        {!valid && <p role="alert">{say("Khoảng kỳ không hợp lệ.", "Invalid period interval.")}</p>}
        {!auto && !groups.length && <Empty>{say("Chọn ít nhất một nhóm bệnh để xem xu hướng.", "Choose a disease group to display its trend.")}</Empty>}
        <ReadStatus data={trends}>
          {trends.value && (displayed.some(group => group.records.length > 0) ? <>
            <AnalysisSummary items={[
              { label: auto ? say("Lượt trong Top " + top, "Top " + top + " encounters") : say("Lượt trong nhóm đã chọn", "Encounters in selected groups"), value: countTotal(displayed.flatMap(group => group.records.map(row => row.case_count))) },
              { label: say("Nhóm hiển thị", "Displayed groups"), value: displayed.length },
              { label: say("Kỳ quan sát", "Observed periods"), value: new Set(displayed.flatMap(group => group.records.map(row => String(row.period)))).size },
            ]} />
            <Card title={trendTitle}>
              <ChartDisplay stateKey="TrendStudy-Plot-0" categoryKind="period" seriesKind="disease" scopeIsFinal title="Disease trends"
                views={[...timelineViews, { id: "small-multiples", mode: "small-multiples", vi: "Biểu đồ riêng từng nhóm", en: "Small multiples" }, annualViews[0]]}
                records={joinDiseaseSeries(displayed)} dimensions={displayed.map((group, i) => ({ key: "series" + i, label: group.name }))} />
              <ChartDataDetails stateKey="TrendStudy-ChartDataDetails-0" title={trendTitle}>
                <RecordGrid<Row> stateKey="TrendStudy-RecordGrid-0" title="Trend observations"
                  records={displayed.flatMap(group => group.records.map(row => ({ ...row, disease_group: group.name })))}
                  columns={[{ key: "disease_group", label: say("Nhóm bệnh", "Disease group") }, { key: "period", label: say("Kỳ", "Period") }, ...counts]} />
              </ChartDataDetails>
            </Card>
          </> : <Empty>{say("Không có dữ liệu ghi nhận trong khoảng kỳ đã chọn.", "No observations in the selected period range.")}</Empty>)}
        </ReadStatus>
        <ExploreData view="trend" filters={{ from_period: from, to_period: to }} selectedGroups={selection}
          enabled={valid && (auto || (!!catalogue.value && validSelection))} />
      </> : <Card title={annualTitle} description={say("Dùng mọi năm có số liệu cho tháng đã chọn.", "Uses every observed year for the selected month.")}
        tools={<AnalyticsFilterActions refresh={() => { annual.reload(); catalogue.reload(); }} />}>
        <ReadStatus data={catalogue}>
          <div className="mc-analysis-scope-row mc-chart-scope">
            <SearchableCombobox label={say("Tập trung nhóm bệnh", "Focus disease group")}
              searchLabel={say("Tìm nhóm bệnh", "Find disease group")} placeholder={say("Toàn bộ nhóm bệnh", "All disease groups")}
              options={[{ value: "", label: say("Toàn bộ nhóm bệnh", "All disease groups") }, ...groupChoices]} value={activeFocus} onChange={setFocus} />
            <Field label={say("Tháng so sánh", "Comparison month")}>
              <select value={month} onChange={event => setMonth(Number(event.target.value))}>
                {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
              </select>
            </Field>
          </div>
        </ReadStatus>
          <ReadStatus data={annual}>
            <ChartDisplay stateKey="TrendStudy-Plot-1" categoryKind="year" scopeIsFinal title="Year over year" views={annualViews}
              records={(annual.value || []).map(row => ({ ...row, label: row.year }))} dimensions={counts} />
            <ChartDataDetails title={annualTitle} stateKey="trend-annual-data">
              <RecordGrid stateKey="trend-annual-rows" title={annualTitle} records={annual.value || []}
                columns={[{ key: "year", label: say("Năm", "Year") }, ...counts]} />
            </ChartDataDetails>
          </ReadStatus>
          <ExploreData view="annual" filters={{ month }} fixedGroups={activeFocus ? [activeFocus] : undefined} enabled={!!catalogue.value} />
      </Card>}
    </AnalysisTabs>
  </div>;
}
