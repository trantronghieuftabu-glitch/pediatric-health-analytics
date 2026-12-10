import { gateway, type Row } from "../network/client";
import { SeasonChart, columnView, donutView, groupedColumnView, horizontalView } from "./SeasonChart";
import { useWords } from "../state/locale";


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
  const { say, language } = useWords();
  const order = ["Dưới 1 tuổi", "1-5 tuổi", "6-10 tuổi", "11-15 tuổi", "Trên 15 tuổi", "Không rõ"];
  const english = ["Under 1", "1–5 years", "6–10 years", "11–15 years", "Over 15", "Unspecified"];
  const recordedAges = [...new Set(data.ages.map(row => String(row.age_group)))];
  const ageLabels = [...order.filter(age => recordedAges.includes(age)),
    ...recordedAges.filter(age => !order.includes(age)).sort()];
  const seasonName = (season: unknown) => season === "Mùa khô"
    ? say("Mùa khô", "Dry season") : say("Mùa mưa", "Rainy season");
  const ages = data.seasons.map(row => ({
    label: seasonName(row.season),
    ...Object.fromEntries(ageLabels.map((age, i) => ["age_" + i,
      data.ages.find(value => value.season === row.season && value.age_group === age)?.case_count ?? 0])),
  }));
  const percentage = new Intl.NumberFormat(language === "vi" ? "vi-VN" : "en", {
    style: "percent", maximumFractionDigits: 1,
  });
  const seasons = data.seasons.map(row => ({
    ...row, label: seasonName(row.season),
    share: row.share == null ? "—" : percentage.format(Number(row.share) / 100),
  }));
  const unit = say(" lượt", " encounters");
  return <div className="mc-season-overview-grid">
    <SeasonChart stateKey="season-totals" title={say("Tổng lượt và tỷ trọng theo mùa", "Seasonal totals and shares")}
      description={seasons.map(row => row.label + " " + row.share).join(" · ")}
      categoryKind="fixed" records={seasons} views={[columnView, horizontalView, donutView]}
      dimensions={[{ key: "case_count", label: say("Lượt bệnh viện", "Hospital encounters"), unit }]}
      tooltipFields={[{ key: "share", label: say("Tỷ trọng", "Share") }]} />
    <SeasonChart stateKey="season-age-distribution" title={say("Phân bố nhóm tuổi theo mùa", "Age distribution by season")}
      categoryKind="fixed" records={ages} verticalStack
      views={[{ id: "stacked", mode: "stacked", vi: "Cột chồng", en: "Stacked columns" }, groupedColumnView]}
      dimensions={ageLabels.map((age, index) => ({ key: "age_" + index, label: say(age, english[order.indexOf(age)] ?? age), unit }))} />
  </div>;
}
