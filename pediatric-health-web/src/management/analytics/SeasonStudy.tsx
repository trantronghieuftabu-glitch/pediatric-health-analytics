import { RotateCcw } from "lucide-react";
import { useSavedState, useScreenMemory, stateRules as rules } from "../state/screenState";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { Field, ReadStatus } from "../interface/Elements";
import { distributionViews, seasonalViews } from "../interface/ChartDisplay";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { AnalysisSummary, RefreshAnalysis } from "./AnalysisSummary";
import { AnalysisTabs, useAnalysisTab } from "./AnalysisTabs";
import { ExploreData } from "./ExploreData";
import { TopChoice } from "./Controls";
import { SeasonChart, donutView, groupedColumnView, horizontalView } from "./SeasonChart";
import { SeasonOverview, loadSeasonProfile, type SeasonProfile } from "./SeasonOverview";
import { SeasonTimeline } from "./SeasonTimeline";
import "./season-pilot.css";

const sections = ["overview", "groups", "time"] as const;

export default function SeasonStudy() {
  const { say, language } = useWords();
  const memory = useScreenMemory();
  const [section, setSection] = useAnalysisTab(sections);
  const [season, setSeason] = useSavedState("season", "", rules.oneOf(["", "Mùa mưa", "Mùa khô"]));
  const [top, setTop] = useSavedState("top", 10, rules.oneOf([5, 8, 10]));
  const [month, setMonth] = useSavedState("month", 1, rules.integer(1, 12));
  const seasonLabel = season === "Mùa mưa" ? say("Mùa mưa", "Rainy season") :
    season === "Mùa khô" ? say("Mùa khô", "Dry season") : say("Tất cả mùa", "All seasons");
  const titles = {
    overview: say("Tổng quan", "Overview"),
    groups: say("Nhóm bệnh", "Disease groups"),
    time: say("Theo thời gian", "Over time"),
  };
  const profile = useRead(["seasonal-profile", season, top],
    signal => loadSeasonProfile(signal, season, top), true, "/api/dashboard/seasonal-profile");
  const number = new Intl.NumberFormat(language === "vi" ? "vi-VN" : "en");

  return <div className="mc-analytics-page mc-season-study">
    <section className="mc-season-scope" aria-label={say("Bộ lọc phân tích", "Analysis filters")}>
      <Field label={say("Mùa", "Season")}>
        <select value={season} onChange={event => setSeason(event.target.value)}>
          <option value="">{say("Tất cả mùa", "All seasons")}</option>
          <option value="Mùa mưa">{say("Mùa mưa", "Rainy season")}</option>
          <option value="Mùa khô">{say("Mùa khô", "Dry season")}</option>
        </select>
      </Field>
      <div className="mc-analysis-filter-actions">
        <button type="button" onClick={memory?.reset}>
          <RotateCcw size={16} aria-hidden="true" />{say("Đặt lại mặc định", "Reset defaults")}
        </button>
        <RefreshAnalysis refresh={profile.reload} />
      </div>
    </section>

    <AnalysisTabs tabs={sections} titles={titles} value={section} change={setSection}
      label={say("Các góc phân tích theo mùa", "Season analysis views")}>
      {section === "groups" && <div className="mc-season-group-scope">
        <TopChoice value={top} change={setTop} />
      </div>}
      <ReadStatus data={profile}>
        {profile.value && (section === "overview" ? <>
          <AnalysisSummary items={[
            { label: say("Tổng lượt trong mùa đang lọc", "Total encounters in the season filter"), value: number.format(profile.value.total_cases) },
            { label: say("Mùa đang chọn", "Selected season"), value: seasonLabel },
            { label: say("Tháng có dữ liệu", "Observed months"), value: number.format(profile.value.observed_periods) },
          ]} />
          <SeasonOverview data={profile.value} />
        </> : section === "groups" ? <SeasonGroups data={profile.value} seasonLabel={seasonLabel} /> :
          <SeasonTimeline data={profile.value} season={season} month={month} changeMonth={setMonth} />)}
      </ReadStatus>
      <ExploreData view="seasonal" filters={{ season }} stateKey={section} />
    </AnalysisTabs>
  </div>;
}

function SeasonGroups({ data, seasonLabel }: { data: SeasonProfile; seasonLabel: string }) {
  const { say, language } = useWords();
  const number = new Intl.NumberFormat(language === "vi" ? "vi-VN" : "en");
  const distribution = say("Phân bố nhóm bệnh theo mùa", "Observed seasonal disease groups");
  const details = say("Chi tiết nhóm bệnh trong mùa", "Seasonal disease detail");
  const peaks = say("Tháng có số lượt trung bình lớn nhất", "Peak observed months");
  const scope = say("Trong các nhóm đang hiển thị", "Within the displayed groups");
  const unit = say(" lượt", " encounters");
  return <>
    <AnalysisSummary items={[
      { label: say("Nhóm bệnh hiển thị", "Displayed disease groups"), value: data.groups.length },
      { label: say("Tổng lượt trong các nhóm hiển thị", "Encounters in the displayed groups"), value: number.format(data.groups.reduce((sum, row) => sum + Number(row.case_count), 0)) },
    ]} />
    <SeasonChart stateKey="SeasonStudy-ChartDisplay-1" title={distribution} categoryKind="disease" colorByCategory
      description={scope} scopeLabel={seasonLabel + " · " + scope}
      views={[{ ...horizontalView, vi: "Thanh xếp hạng", en: "Ranked bars" }, donutView, distributionViews[1], distributionViews[0]]}
      records={data.groups.map(row => ({ ...row, label: row.disease_group }))}
      dimensions={[{ key: "case_count", label: say("Lượt bệnh viện", "Hospital encounters"), unit }]} />
    <SeasonChart stateKey="SeasonStudy-ChartDisplay-0" title={say("So sánh mùa", "Season comparison")} categoryKind="disease"
      description={say("Top nhóm bệnh trong mùa đang lọc", "Top disease groups in the season filter")}
      views={[groupedColumnView,
        { ...seasonalViews[0], vi: "Thanh ngang theo nhóm", en: "Grouped horizontal bars" },
        { ...seasonalViews[1], vi: "So sánh Lollipop", en: "Lollipop comparison" }]}
      records={data.contrast.map(row => ({ ...row, label: row.disease_group }))}
      dimensions={[
        { key: "dry_season_cases", label: say("Mùa khô", "Dry season"), color: "var(--mc-chart-amber)", unit },
        { key: "rainy_season_cases", label: say("Mùa mưa", "Rainy season"), color: "var(--mc-chart-teal)", unit },
      ]} />
    <div className="mc-season-tables">
      <section className="mc-panel" aria-label={details}>
        <h2>{details}</h2>
        <ChartDataDetails stateKey="SeasonStudy-ChartDataDetails-0" title={details}>
          <RecordGrid stateKey="SeasonStudy-RecordGrid-0" title={details}
            records={data.groups} columns={[
            { key: "disease_group", label: say("Nhóm bệnh", "Disease group") },
            { key: "season", label: say("Mùa", "Season"), render: () => seasonLabel },
            { key: "case_count", label: say("Lượt", "Encounters") },
          ]} />
        </ChartDataDetails>
      </section>
      <section className="mc-panel" aria-label={peaks}>
        <h2>{peaks}</h2>
        <p className="mc-panel-description">{say("Trung bình theo tháng có dữ liệu qua các năm.", "Average across observed years for each month.")}</p>
        <ChartDataDetails stateKey="SeasonStudy-ChartDataDetails-1" title={peaks}>
          <RecordGrid stateKey="SeasonStudy-RecordGrid-1" title={peaks} records={data.peaks} columns={[
            { key: "disease_group", label: say("Nhóm bệnh", "Disease group") },
            { key: "peak_month", label: say("Tháng", "Month") },
            { key: "avg_cases", label: say("Lượt trung bình", "Average encounters") },
          ]} />
        </ChartDataDetails>
      </section>
    </div>
  </>;
}
