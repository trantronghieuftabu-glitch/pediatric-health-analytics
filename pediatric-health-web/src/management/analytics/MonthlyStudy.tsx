import { AnalyticsFilterPanel, AnalyticsChartPanel as Card, AnalyticsDataPanel } from "./AnalyticsLayout";
import { useSavedState, useSavedChoiceCheck, stateRules as rules } from "../state/screenState";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { gateway, type Row } from "../network/client";
import { ReadStatus, Empty } from "../interface/Elements";
import { WholeMonthComposition } from "./WholeMonthComposition";
import { ChartDisplay, monthlyViews } from "../interface/ChartDisplay";
import { Plot } from "../interface/Plot";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { observations } from "./observations";
import { PeriodChoice, TopChoice } from "./Controls";
import { AnalysisSummary } from "./AnalysisSummary";
export default function MonthlyStudy() {
  const { say } = useWords();
  const [chosen, setChosen] = useSavedState("period", "", rules.period),
    [top, setTop] = useSavedState("top", 10, rules.oneOf([5,8,10]));
  const periods = useRead("monthly-periods", (signal) =>
    observations("periods", {}, signal),
    true, "/api/dashboard/periods",
  );
  const period = chosen || String(periods.value?.at(-1)?.period || "");
  const validPeriod = !chosen || !!periods.value?.some(row => row.period === chosen);
  useSavedChoiceCheck("period", !!periods.value, validPeriod, () => setChosen(""));
  const study = useRead(
    ["month", period, top],
    async (signal) => {
      const [summary, groups, shares, changes] = await Promise.all([
        gateway.send<Row>("/api/dashboard/summary-card", {
          query: { period },
          signal,
        }),
        observations(
          "top-disease-groups-by-month",
          { period, limit: top },
          signal,
        ),
        observations(
          "disease-percentage-by-month",
          { period, limit: top },
          signal,
        ),
        observations("monthly-comparison", { period, limit: top, rank_by: "current" }, signal),
      ]);
      return { summary, groups, shares, changes, previousObserved: changes.some(row => row.previous_cases != null) };
    },
    Boolean(period) && !!periods.value && validPeriod,
    ["/api/dashboard/summary-card", "/api/dashboard/top-disease-groups-by-month", "/api/dashboard/disease-percentage-by-month", "/api/dashboard/monthly-comparison"],
  );
  return (
    <div className="mc-stack mc-monthly-study mc-analytics-page">
      <AnalyticsFilterPanel refresh={study.reload}>
        <PeriodChoice
          all={false}
          records={periods.value || []}
          value={period}
          change={setChosen}
        />
        <TopChoice value={top} change={setTop} />

      </AnalyticsFilterPanel>
      <ReadStatus data={periods}>{!period && <Empty />}</ReadStatus>
      <ReadStatus data={study}>
        {study.value && (
          <>
            <AnalysisSummary items={["total_cases", "previous_month_cases", "change_percent"].map((key, i) => ({
              label: [say("Lượt tháng này", "Current encounters"), say("Lượt tháng trước", "Previous encounters"), say("Thay đổi (%)", "Change (%)")][i],
              value: study.value!.summary[key] == null || i > 0 && !study.value!.previousObserved ? "—" : i === 2 ? String(study.value!.summary[key]) : Number(study.value!.summary[key]).toLocaleString("vi-VN"),
            }))} />
            <div className="mc-analytics-chart-grid">
              <Card
                title={say("Nhóm bệnh theo tháng", "Monthly disease groups")}
              >
                <ChartDisplay stateKey="MonthlyStudy-ChartDisplay-0"
                  categoryKind="disease" previewLimit={top} scopeIsFinal
                  title={say("Nhóm bệnh theo tháng", "Monthly disease groups")}
                  views={monthlyViews}
                  colorByCategory
                  records={study.value.groups.map((row) => ({
                    ...row,
                    label: row.disease_group,
                  }))}
                  dimensions={[
                    { key: "case_count", label: say("Lượt", "Encounters") },
                  ]}
                />
              </Card>
              <Card
                title={say(
                  "Tỷ trọng trong toàn bộ tháng",
                  "Share of all monthly encounters",
                )}
              >
                <WholeMonthComposition records={study.value.shares} />
                <p className="mc-muted">
                  {say("Tỷ lệ tính trên tổng lượt của cả tháng.", "Percentages use all encounters in the month.")}
                </p>
              </Card>
            </div>
            <Card
              title={say(
                "So sánh với tháng trước",
                "Previous-month comparison",
              )}
            >
              <Plot stateKey="MonthlyStudy-Plot-0"
                categoryKind="disease" previewLimit={top} scopeIsFinal
                title={say("So sánh lượt bệnh viện giữa hai tháng", "Hospital encounters across two months")}
                mode="combo"
                records={study.value.changes.map((row) => ({ ...row, label: row.disease_group }))}
                dimensions={[
                  { key: "previous_cases", label: say("Tháng trước", "Previous month") },
                  { key: "current_cases", label: say("Tháng này", "Current month") },
                ]}
              />

            </Card>
            <AnalyticsDataPanel title={say("Số liệu chi tiết", "Detailed counts")}>
              <ChartDataDetails stateKey="MonthlyStudy-ChartDataDetails-0" title={say("So sánh với tháng trước", "Previous-month comparison")}>
                <RecordGrid stateKey="MonthlyStudy-RecordGrid-0"
                  title="Monthly change"
                  records={study.value.changes}
                  columns={[
                    {
                      key: "disease_group",
                      label: say("Nhóm bệnh", "Disease group"),
                    },
                    { key: "current_cases", label: say("Tháng này", "Current") },
                    {
                      key: "previous_cases",
                      label: say("Tháng trước", "Previous"),
                    },
                    { key: "change_percent", label: "%" },
                    { key: "trend", label: say("Xu hướng", "Trend") },
                  ]}
                />
              </ChartDataDetails>
            </AnalyticsDataPanel>
          </>
        )}
      </ReadStatus>
    </div>
  );
}
