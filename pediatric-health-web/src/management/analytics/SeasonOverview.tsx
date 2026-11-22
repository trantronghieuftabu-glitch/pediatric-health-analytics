import { gateway, type Row } from "../network/client";
import { Plot } from "../interface/Plot";
import { useWords } from "../state/locale";
import { AnalyticsChartPanel as Card } from "./AnalyticsLayout";

export interface SeasonProfile {
  total_cases: number;
  observed_periods: number;
  monthly: Row[];
  seasons: Row[];
  ages: Row[];
  groups: Row[];
  contrast: Row[];
  peaks: Row[];
}

export async function loadSeasonProfile(signal: AbortSignal, season: string, top: number) {
  const data = await gateway.send<SeasonProfile>("/api/dashboard/seasonal-profile", {
    query: { season: season || undefined, limit: top }, signal,
  });
  const count = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  if (!data || !count(data.total_cases) || !count(data.observed_periods)
      || ![data.monthly, data.seasons, data.ages, data.groups, data.contrast, data.peaks].every(Array.isArray)
      || data.monthly.some(row => !Number.isInteger(row.year) || Number(row.year) < 1
        || !Number.isInteger(row.month) || Number(row.month) < 1 || Number(row.month) > 12 || !count(row.case_count))
      || [...data.seasons, ...data.ages, ...data.groups].some(row => !count(row.case_count))
      || data.monthly.reduce((sum, row) => sum + Number(row.case_count), 0) !== data.total_cases
      || data.seasons.reduce((sum, row) => sum + Number(row.case_count), 0) !== data.total_cases
      || data.ages.reduce((sum, row) => sum + Number(row.case_count), 0) !== data.total_cases) {
    throw new Error("Dữ liệu phân tích mùa chưa nhất quán. Vui lòng tải lại.");
  }
  return data;
}

export function monthlyYearSeries(rows: Row[]): { years: number[]; records: Row[] } {
  const years = [...new Set(rows.map(row => Number(row.year)))].sort((a, b) => a - b);
  return {
    years,
    records: rows.length ? Array.from({ length: 12 }, (_, index) => ({
      label: String(index + 1),
      ...Object.fromEntries(years.map(year => ["year_" + year,
        rows.find(row => row.year === year && row.month === index + 1)?.case_count ?? null])),
    })) : [],
  };
}

export function SeasonOverview({ data }: { data: SeasonProfile }) {
  const { say } = useWords();
  const monthly = monthlyYearSeries(data.monthly);
  const order = ["Dưới 1 tuổi", "1-5 tuổi", "6-10 tuổi", "11-15 tuổi", "Trên 15 tuổi", "Không rõ"];
  const recordedAges = [...new Set(data.ages.map(row => String(row.age_group)))];
  const ageLabels = [...order.filter(age => recordedAges.includes(age)),
    ...recordedAges.filter(age => !order.includes(age)).sort()];
  const seasonName = (season: unknown) => season === "Mùa khô" ? say("Mùa khô", "Dry season") : say("Mùa mưa", "Rainy season");
  const ages = data.seasons.map(row => ({
    label: seasonName(row.season),
    ...Object.fromEntries(ageLabels.map((age, i) => ["age_" + i,
      data.ages.find(value => value.season === row.season && value.age_group === age)?.case_count ?? 0])),
  }));
  const unit = say(" lượt", " encounters");
  return <>
    <Card title={say("Xu hướng số lượt bệnh theo tháng", "Monthly encounter trends")}
      description={say("Tháng 1–12 · Mỗi đường là một năm · Khoảng trống là tháng chưa có dữ liệu hoặc ngoài mùa đang chọn.",
        "Months 1–12 · One line per year · Gaps are unobserved months or outside the selected season.")}>
      <Plot stateKey="season-monthly-trend" title={say("Xu hướng số lượt bệnh theo tháng", "Monthly encounter trends")}
        mode="line" categoryKind="month" seriesKind="year" records={monthly.records}
        dimensions={monthly.years.map(year => ({ key: "year_" + year, label: String(year), unit }))} />
    </Card>
    <div className="mc-analytics-chart-grid">
      <Card title={say("Tổng lượt và tỷ trọng theo mùa", "Seasonal totals and shares")}
        description={say("Tất cả nhóm bệnh trong mùa đang lọc · Không giới hạn theo Top nhóm.", "All disease groups in the season filter · Not limited to Top groups.")}>
        <Plot stateKey="season-totals" title={say("Tổng lượt theo mùa", "Seasonal totals")} mode="bar" categoryKind="fixed"
          records={data.seasons.map(row => ({ ...row, label: seasonName(row.season) }))}
          dimensions={[{ key: "case_count", label: say("Lượt bệnh viện", "Hospital encounters"), unit }]}
          tooltipFields={[{ key: "case_count", label: say("Số lượt", "Encounters") }, { key: "share", label: say("Tỷ trọng (%)", "Share (%)") }]} />
        <p className="mc-muted">{data.seasons.map(row => `${seasonName(row.season)}: ${row.share == null ? "—" : Number(row.share).toFixed(1) + "%"}`).join(" · ")}</p>
      </Card>
      <Card title={say("Phân bố nhóm tuổi theo mùa", "Age distribution by season")}
        description={say("Nhóm tuổi đã ghi nhận · Giữ cả nhóm không rõ và trên 15 tuổi · Không giới hạn theo Top nhóm bệnh.",
          "Recorded age groups · Includes unspecified and over 15 · Not limited to Top disease groups.")}>
        <Plot stateKey="season-age-distribution" title={say("Phân bố nhóm tuổi theo mùa", "Age distribution by season")}
          mode="stacked" categoryKind="fixed" records={ages} dimensions={ageLabels.map((age, index) => ({ key: "age_" + index, label: age, unit }))} />
      </Card>
    </div>
  </>;
}
