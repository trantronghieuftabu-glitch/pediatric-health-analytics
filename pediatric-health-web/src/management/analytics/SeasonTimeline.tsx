import { Field } from "../interface/Elements";
import { useWords } from "../state/locale";
import { SeasonChart, columnView, groupedColumnView, horizontalView, lineView } from "./SeasonChart";
import { SeasonHeatmap, monthsForSeason } from "./SeasonHeatmap";
import { monthlyYearSeries, type SeasonProfile } from "./SeasonOverview";

export function SeasonTimeline({ data, season, month, changeMonth }: {
  data: SeasonProfile;
  season: string;
  month: number;
  changeMonth: (value: number) => void;
}) {
  const { say } = useWords();
  const monthly = monthlyYearSeries(data.monthly);
  const allowed = monthsForSeason(season);
  const effectiveMonth = allowed.includes(month) ? month : allowed[0];
  const monthRecords = monthly.years.map(year => ({
    label: year,
    case_count: monthly.records[effectiveMonth - 1]?.[`year_${year}`] ?? null,
  }));
  const unit = say(" lượt", " encounters");

  return <>
    <SeasonChart stateKey="season-monthly-trend" className="mc-season-time-trend"
      title={say("Xu hướng số lượt bệnh theo tháng", "Monthly encounter trends")}
      description={say("Tháng 1–12 · Khoảng trống là tháng chưa quan sát hoặc ngoài mùa.", "Months 1–12 · Gaps mark unobserved months or months outside the season.")}
      categoryKind="month" seriesKind="year" showAllTicks records={monthly.records}
      dimensions={monthly.years.map(year => ({ key: `year_${year}`, label: String(year), unit }))}
      views={[lineView, groupedColumnView, {
        id: "heatmap", mode: "line", vi: "Heatmap", en: "Heatmap",
        renderCanvas: expanded => <SeasonHeatmap records={data.monthly} season={season}
          statePrefix={expanded ? "expanded-season-heatmap" : undefined} />,
      }]} />
    <SeasonChart stateKey="SeasonStudy-Plot-0" categoryKind="year"
      title={say("Cùng tháng qua các năm", "Same month across years")}
      description={say("Tổng lượt của tất cả nhóm bệnh trong tháng đã chọn.", "Encounters across all disease groups for the selected month.")}
      controls={<div className="mc-season-month"><Field label={say("Tháng so sánh", "Comparison month")}>
        <select value={effectiveMonth} onChange={event => changeMonth(Number(event.target.value))}>
          {allowed.map(value => <option key={value} value={value}>{say(`Tháng ${value}`, `Month ${value}`)}</option>)}
        </select>
      </Field></div>}
      views={[columnView, lineView, horizontalView]} records={monthRecords}
      dimensions={[{ key: "case_count", label: say("Lượt bệnh viện", "Hospital encounters"), unit }]} />
  </>;
}
