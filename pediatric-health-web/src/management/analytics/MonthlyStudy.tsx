import { AnalyticsFilterPanel, AnalyticsChartPanel as Card } from "./AnalyticsLayout";
import { useSavedState, useSavedChoiceCheck, stateRules as rules } from "../state/screenState";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { gateway, type Row } from "../network/client";
import { ReadStatus, Empty } from "../interface/Elements";
import { WholeMonthComposition } from "./WholeMonthComposition";
import { ChartDisplay, compositionViews, seasonalViews, type ChartView } from "../interface/ChartDisplay";
import { AnalysisTabs, useAnalysisTab } from "./AnalysisTabs";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { observations } from "./observations";
import { PeriodChoice, TopChoice } from "./Controls";
import { AnalysisSummary } from "./AnalysisSummary";
import { ExploreData } from "./ExploreData";

const tabs = ["distribution", "comparison"] as const;
const comparisonViews: ChartView[] = [
  { id: "combo", mode: "combo", vi: "Cột và đường", en: "Columns and line" },
  { id: "columns", mode: "bar", vi: "Cột nhóm", en: "Grouped columns" }, seasonalViews[0],
];
export default function MonthlyStudy() {
  const { say, language } = useWords();
  const [tab, setTab] = useAnalysisTab(tabs);
  const [chosen, setChosen] = useSavedState("period", "", rules.period);
  const [top, setTop] = useSavedState("top", 10, rules.oneOf([5, 8, 10]));
  const periods = useRead("monthly-periods", signal => observations("periods", {}, signal), true, "/api/dashboard/periods");
  const period = chosen || String(periods.value?.at(-1)?.period || "");
  const validPeriod = !chosen || !!periods.value?.some(row => row.period === chosen);
  useSavedChoiceCheck("period", !!periods.value, validPeriod, () => setChosen(""));
  const ready = Boolean(period) && !!periods.value && validPeriod;
  const summary = useRead(["month-total", period], signal =>
    gateway.send<Row>("/api/dashboard/summary-card", { query: { period }, signal }), ready, "/api/dashboard/summary-card");
  const distribution = useRead(["month-distribution", period, top], async signal => {
    const [groups, shares] = await Promise.all([
      observations("top-disease-groups-by-month", { period, limit: top }, signal),
      observations("disease-percentage-by-month", { period, limit: top }, signal),
    ]);
    return { groups, shares };
  }, ready && tab === "distribution", ["/api/dashboard/top-disease-groups-by-month", "/api/dashboard/disease-percentage-by-month"]);
  const changes = useRead(["month-comparison", period, top],
    signal => observations("monthly-comparison", { period, limit: top, rank_by: "current" }, signal),
    ready && tab === "comparison", "/api/dashboard/monthly-comparison");
  const previousObserved = periods.value?.some(row => row.period === summary.value?.previous_period);
  const groupTitle = say("Nhóm bệnh theo tháng", "Monthly disease groups");
  const shareTitle = say("Tỷ trọng trong toàn bộ tháng", "Share of all monthly encounters");
  const comparisonTitle = say("So sánh với tháng trước", "Previous-month comparison");
  const groupColumn = { key: "disease_group", label: say("Nhóm bệnh", "Disease group") };
  const countColumn = { key: "case_count", label: say("Lượt", "Encounters") };
  return <div className="mc-stack mc-monthly-study mc-analytics-page">
    <AnalyticsFilterPanel refresh={() => { periods.reload(); summary.reload(); (tab === "distribution" ? distribution : changes).reload(); }}>
      <PeriodChoice all={false} records={periods.value || []} value={period} change={setChosen} />
    </AnalyticsFilterPanel>
    <ReadStatus data={periods}>{!period && <Empty />}</ReadStatus>
    <AnalysisTabs tabs={tabs} value={tab} change={setTab} label={say("Các góc phân tích theo tháng", "Monthly analysis views")}
      titles={{ distribution: say("Phân bố nhóm bệnh", "Disease group distribution"), comparison: comparisonTitle }}>
      <div className="mc-analysis-scope-row"><TopChoice value={top} change={setTop} /></div>
      <ReadStatus data={summary}>{summary.value && <AnalysisSummary items={["total_cases", "previous_month_cases", "change_percent"].map((key, i) => {
        const value = summary.value?.[key];
        return {
          label: [say("Lượt tháng này", "Current encounters"), say("Lượt tháng trước", "Previous encounters"), say("Thay đổi (%)", "Change (%)")][i],
          value: value == null || (i > 0 && !previousObserved) ? "—" : i === 2 ? String(value) : Number(value).toLocaleString(language === "vi" ? "vi-VN" : "en"),
        };
      })} />}</ReadStatus>
      {tab === "distribution" ? <ReadStatus data={distribution}>{distribution.value && <div className="mc-analytics-chart-grid">
        <Card title={groupTitle}>
          <ChartDisplay stateKey="MonthlyStudy-ChartDisplay-0" categoryKind="disease" previewLimit={top} scopeIsFinal
            title={groupTitle} views={[compositionViews[1], compositionViews[0], ...compositionViews.slice(2)]} colorByCategory
            records={distribution.value.groups.map(row => ({ ...row, label: row.disease_group }))} dimensions={[countColumn]} />
          <ChartDataDetails stateKey="month-ranking-data" title={groupTitle}>
            <RecordGrid title={groupTitle} records={distribution.value.groups} columns={[groupColumn, countColumn]} />
          </ChartDataDetails>
        </Card>
        <Card title={shareTitle} description={say("Tỷ lệ tính trên tổng lượt của cả tháng.", "Shares use all encounters in the month.")}>
          <WholeMonthComposition records={distribution.value.shares} />
          <ChartDataDetails stateKey="month-share-data" title={shareTitle}>
            <RecordGrid title={shareTitle} records={distribution.value.shares} columns={[groupColumn, countColumn,
              { key: "percentage", label: say("Tỷ trọng (%)", "Share (%)") }]} />
          </ChartDataDetails>
        </Card>
      </div>}</ReadStatus> : <ReadStatus data={changes}>{changes.value && <Card title={comparisonTitle}
        description={say("Xếp hạng theo số lượt tháng này.", "Ranked by current-month encounters.")}>
        <ChartDisplay stateKey="MonthlyStudy-Plot-0" categoryKind="disease" previewLimit={top} scopeIsFinal
          title={say("So sánh lượt bệnh viện giữa hai tháng", "Hospital encounters across two months")} views={comparisonViews}
          records={changes.value.map(row => ({ ...row, label: row.disease_group }))}
          dimensions={[
            { key: "previous_cases", label: say("Tháng trước", "Previous month") },
            { key: "current_cases", label: say("Tháng này", "Current month") },
          ]} />
        <ChartDataDetails stateKey="MonthlyStudy-ChartDataDetails-0" title={comparisonTitle}>
          <RecordGrid stateKey="MonthlyStudy-RecordGrid-0" title="Monthly change" records={changes.value} columns={[groupColumn,
            { key: "current_cases", label: say("Tháng này", "Current") }, { key: "previous_cases", label: say("Tháng trước", "Previous") },
            { key: "change_percent", label: "%" }, { key: "trend", label: say("Xu hướng", "Trend") }]} />
        </ChartDataDetails>
      </Card>}</ReadStatus>}
      <ExploreData view="monthly" stateKey={tab} filters={{ period, ranking: tab === "comparison" ? "comparison" : undefined }} enabled={ready} />
    </AnalysisTabs>
  </div>;
}

