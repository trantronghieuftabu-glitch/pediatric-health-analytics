import { useSavedState, stateRules as rules } from "../state/screenState";
import { ChartColumn, ChartLine } from "lucide-react";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { Field, ReadStatus } from "../interface/Elements";
import { ChartDisplay, seasonalViews, distributionViews } from "../interface/ChartDisplay";
import { Plot } from "../interface/Plot";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { TopChoice } from "./Controls";
import { SeasonHeatmap, monthsForSeason } from "./SeasonHeatmap";
import { SeasonOverview, loadSeasonProfile } from "./SeasonOverview";
import { AnalysisSummary } from "./AnalysisSummary";
import { AnalyticsFilterPanel, AnalyticsChartPanel as Card, AnalyticsDataPanel } from "./AnalyticsLayout";
export default function SeasonStudy() {
  const { say } = useWords();
  const [season, setSeason] = useSavedState("season", "", rules.oneOf(["", "Mùa mưa", "Mùa khô"])),
    [top, setTop] = useSavedState("top", 10, rules.oneOf([5,8,10])),
    [month, setMonth] = useSavedState("month", 1, rules.integer(1,12)),
    [timeView, setTimeView] = useSavedState("time-view", "comparison", rules.oneOf(["comparison","heatmap"]));
  const allowedMonths = monthsForSeason(season);
  const effectiveMonth = allowedMonths.includes(month) ? month : allowedMonths[0];
  const observationsQuery = useRead(
    ["seasonal-profile", season, top],
    signal => loadSeasonProfile(signal, season, top),
    true, "/api/dashboard/seasonal-profile",
  );
  return (
    <div className="mc-stack mc-season-study mc-analytics-page">
      <AnalyticsFilterPanel refresh={observationsQuery.reload} status={say("Mùa áp dụng cho toàn bộ biểu đồ. Top chỉ giới hạn nhóm bệnh; tháng so sánh chỉ áp dụng biểu đồ cùng tháng qua các năm.", "Season applies to all charts. Top limits disease groups; comparison month only affects the same-month comparison.")}>
        <Field
          label={say(
            "Tháng so sánh qua các năm",
            "Calendar month across years",
          )}
        >
          <select
            value={effectiveMonth}
            onChange={(e) => setMonth(Number(e.target.value))}
          >
            {allowedMonths.map(value => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </Field>
        <Field label={say("Mùa", "Season")}>
          <select value={season} onChange={(e) => setSeason(e.target.value)}>
            <option value="">{say("Tất cả mùa", "All seasons")}</option>
            <option value="Mùa mưa">{say("Mùa mưa", "Rainy season")}</option>
            <option value="Mùa khô">{say("Mùa khô", "Dry season")}</option>
          </select>
        </Field>
        <TopChoice value={top} change={setTop} />
        <Field label={say("Hiển thị theo thời gian", "Calendar view")}><select value={timeView} onChange={(event) => setTimeView(event.target.value)}>
                  <option value="comparison">{say("Cùng tháng qua các năm", "Same month across years")}</option>
                  <option value="heatmap">{say("Heatmap tháng/năm", "Month/year heatmap")}</option>
                </select></Field>
      </AnalyticsFilterPanel>
      <ReadStatus data={observationsQuery}>
        {observationsQuery.value && (
          <>
            <AnalysisSummary items={[
              { label: say("Tổng lượt trong mùa đang lọc", "Total encounters in the season filter"), value: observationsQuery.value.total_cases },
              { label: say("Nhóm hiển thị", "Displayed groups"), value: observationsQuery.value.groups.length },
              { label: say("Mùa đang chọn", "Selected season"), value: season || say("Tất cả mùa", "All seasons") },
            ]} />
            <SeasonOverview data={observationsQuery.value} />
            <div className="mc-analytics-chart-grid">
              <Card title={say("So sánh mùa", "Season comparison")} icon={<ChartColumn size={19} />} description={say("Top nhóm bệnh trong mùa đang lọc", "Top disease groups in the season filter")}>
                <ChartDisplay stateKey="SeasonStudy-ChartDisplay-0"
                  categoryKind="disease" previewLimit={top} scopeIsFinal
                  title={say("So sánh mùa", "Season comparison")}
                  views={seasonalViews}
                  records={observationsQuery.value.contrast.map((row) => ({
                    ...row,
                    label: row.disease_group,
                  }))}
                  dimensions={[
                    {
                      key: "dry_season_cases",
                      label: say("Mùa khô", "Dry season"),
                      color: "var(--mc-chart-amber)",
                    },
                    {
                      key: "rainy_season_cases",
                      label: say("Mùa mưa", "Rainy season"),
                      color: "var(--mc-chart-teal)",
                    },
                  ]}
                />
              </Card>
              <Card
                icon={<ChartLine size={19} />}
                title={timeView === "heatmap" ? say("Lượt bệnh viện theo tháng/năm", "Hospital encounters by month and year") : say("Cùng tháng qua các năm", "Same month across years")}
                description={timeView === "heatmap" ? season || say("Tất cả mùa", "All seasons") : say(`Tháng ${effectiveMonth} · Mùa đang lọc`, `Month ${effectiveMonth} · Active season filter`)}

              >
                {timeView === "heatmap" ? <SeasonHeatmap records={observationsQuery.value.monthly} season={season} /> : <Plot stateKey="SeasonStudy-Plot-0"
                  categoryKind="year"
                  title="Year over year"
                  records={observationsQuery.value.monthly.filter(row => row.month === effectiveMonth).map((row) => ({
                    ...row,
                    label: row.year,
                  }))}
                  dimensions={[
                    { key: "case_count", label: say("Lượt", "Encounters") },
                  ]}
                />}
              </Card>
            </div>
            <Card
              title={say(
                "Phân bố nhóm bệnh theo mùa",
                "Observed seasonal disease groups",
              )}
            >
              <ChartDisplay stateKey="SeasonStudy-ChartDisplay-1"
                categoryKind="disease" previewLimit={top} scopeIsFinal
                title={say("Nhóm bệnh trong mùa được chọn", "Disease groups in the selected season")}
                views={distributionViews}
                allowedModes={["packed-bubble", "treemap"]}
                scopeLabel={`${season || say("Tất cả mùa", "All seasons")} · ${say("Các nhóm đang hiển thị", "Displayed groups")}`}
                colorByCategory
                records={observationsQuery.value.groups.map((row) => ({ ...row, label: row.disease_group }))}
                dimensions={[{ key: "case_count", label: say("Lượt bệnh viện", "Hospital encounters") }]}
              />

            </Card>
            <AnalyticsDataPanel title={say("Chi tiết nhóm bệnh trong mùa", "Seasonal disease detail")}>
              <ChartDataDetails stateKey="SeasonStudy-ChartDataDetails-0" title={say("Phân bố nhóm bệnh theo mùa", "Seasonal disease distribution")}>
                <RecordGrid stateKey="SeasonStudy-RecordGrid-0"
                  title="Season observations"
                  records={observationsQuery.value.groups}
                  columns={[
                    {
                      key: "disease_group",
                      label: say("Nhóm bệnh", "Disease group"),
                    },
                    { key: "season", label: say("Mùa", "Season") },
                    { key: "case_count", label: say("Lượt", "Encounters") },
                  ]}
                />
              </ChartDataDetails>
            </AnalyticsDataPanel>
            <AnalyticsDataPanel
              description={say("Trung bình theo tháng có dữ liệu qua các năm · Mùa đang lọc", "Average across observed years for each month · Active season filter")}
              title={say(
                "Tháng có số lượt trung bình lớn nhất",
                "Peak observed months",
              )}
            >
              <RecordGrid stateKey="SeasonStudy-RecordGrid-1"
                title="Season peaks"
                records={observationsQuery.value.peaks}
                columns={[
                  {
                    key: "disease_group",
                    label: say("Nhóm bệnh", "Disease group"),
                  },
                  { key: "peak_month", label: say("Tháng", "Month") },
                  {
                    key: "avg_cases",
                    label: say("Lượt trung bình", "Average encounters"),
                  },
                ]}
              />
            </AnalyticsDataPanel>
          </>
        )}
      </ReadStatus>
    </div>
  );
}
