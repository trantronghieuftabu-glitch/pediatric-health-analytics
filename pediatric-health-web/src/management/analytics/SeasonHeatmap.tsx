import { useId, useRef, useState, type CSSProperties } from "react";
import { useSavedState, stateRules as rules } from "../state/screenState";
import type { Row } from "../network/client";
import { useWords } from "../state/locale";
import { observations } from "./observations";
import { Empty } from "../interface/Elements";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid, Pager } from "../interface/RecordGrid";
import { PdfChartExport } from "../reporting/PdfChartExport";
import "../interface/analysis-charts.css";

// Same calendar-month rule as Backend month_to_season_vn; never infer seasons from counts.
export const monthsForSeason = (season: string) => season === "" ? Array.from({ length: 12 }, (_, i) => i + 1) : season === "Mùa mưa" ? [5, 6, 7, 8, 9, 10, 11] : season === "Mùa khô" ? [1, 2, 3, 4, 12] : [];
export async function loadSeasonCalendar(signal: AbortSignal) {
  const records: Row[] = [];
  // This endpoint already allows feature.seasonal; no broader permission is required.
  for (let first = 1; first <= 12; first += 4) {
    const batches = await Promise.all(Array.from({ length: 4 }, (_, index) => first + index).map(async (month) => {
      const rows = await observations("year-over-year", { month }, signal);
      return rows.map((row) => {
        if (row.month != null && Number(row.month) !== month) throw new Error("Tháng dữ liệu không khớp / Observation month mismatch");
        return { ...row, month };
      });
    }));
    records.push(...batches.flat());
  }
  validateCalendar(records);
  return records;
}
function validateCalendar(records: Row[]) {
  const keys = new Set<string>();
  for (const row of records) {
    const year = Number(row.year), month = Number(row.month);
    if (!Number.isInteger(year) || year < 1 || !Number.isInteger(month) || month < 1 || month > 12 ||
      (row.case_count != null && (typeof row.case_count !== "number" || !Number.isFinite(row.case_count) || row.case_count < 0)))
      throw new Error("Dữ liệu tháng/năm không hợp lệ / Invalid calendar observations");
    const key = `${year}-${month}`;
    if (keys.has(key)) throw new Error("Dữ liệu tháng/năm bị trùng / Duplicate calendar observation");
    keys.add(key);
  }
}
export function seasonCalendar(records: Row[], season: string) {
  validateCalendar(records);
  const months = monthsForSeason(season);
  const years = [...new Set(records.map((row) => Number(row.year)))].sort((a, b) => a - b);
  const lookup = new Map(records.map((row) => [`${Number(row.year)}-${Number(row.month)}`, row.case_count]));
  return years.map((year) => ({ year, cells: Array.from({ length: 12 }, (_, index) => {
    const month = index + 1, value = lookup.get(`${year}-${month}`);
    const excluded = !months.includes(month);
    return { year, month, value: excluded || value == null ? null : value as number, state: excluded ? "excluded" : value == null ? "missing" : "observed" };
  }) }));
}
export function SeasonHeatmap({ records, season, statePrefix = "season-heatmap" }: { records: Row[]; season: string; statePrefix?: string }) {
  const { say, language } = useWords();
  const root = useRef<HTMLDivElement>(null);
  const tooltipId = useId();
  const [active, setActive] = useState<{ year: number; month: number }>();
  const [offset, setOffset] = useSavedState(statePrefix + "-offset", 0, rules.integer(0,1000000));
  const calendar = seasonCalendar(records, season);
  const observed = calendar.flatMap((year) => year.cells.filter((cell) => cell.value != null).map((cell) => cell.value as number));
  const maximum = Math.max(0, ...observed);
  const start = Math.min(offset, Math.max(0, Math.floor((calendar.length - 1) / 8) * 8));
  const current = calendar.find((row) => row.year === active?.year)?.cells.find((cell) => cell.month === active?.month);
  const number = (value: number) => value.toLocaleString(language === "vi" ? "vi-VN" : "en");
  const status = (cell: typeof calendar[number]["cells"][number]) => cell.state === "excluded" ? say("Ngoài mùa đang chọn", "Outside selected season") : cell.state === "missing" ? say("Thiếu dữ liệu", "Not observed") : say("Có dữ liệu", "Observed");
  if (!calendar.length) return <Empty>{say("Chưa có số liệu tháng/năm để tạo heatmap.", "No calendar observations are available for the heatmap.")}</Empty>;
  return <div className="mc-season-heatmap">
    <PdfChartExport root={root} title={say("Lượt bệnh viện theo tháng và năm", "Hospital encounters by month and year")}
      description={[`${calendar[start]?.year}–${calendar[Math.min(start + 7, calendar.length - 1)]?.year}`, season,
        say("Đơn vị lượt. Ô trống là thiếu dữ liệu, dấu chấm là ngoài mùa.", "Unit: encounters. A dash is missing data; a dot is outside the season.")].filter(Boolean).join(" · ")}
      identity={[records, season, start]} />
    <div className="mc-heatmap-scroll" ref={root}>
      <table className="mc-heatmap" aria-label={say("Heatmap lượt bệnh viện theo tháng và năm", "Hospital encounters by month and year heatmap")}>
        <thead><tr><th scope="col">{say("Năm / tháng", "Year / month")}</th>{Array.from({ length: 12 }, (_, i) => <th scope="col" key={i}>{i + 1}</th>)}</tr></thead>
        <tbody>{calendar.slice(start, start + 8).map((row) => <tr key={row.year}><th scope="row">{row.year}</th>{row.cells.map((cell) => {
          const intensity = [10, 22, 35, 50, 100][Math.min(4, Math.floor((maximum ? (cell.value ?? 0) / maximum : 0) * 5))];
          const description = `${cell.month}/${cell.year} · ${status(cell)}${cell.value == null ? "" : ` · ${number(cell.value)} ${say("lượt", "encounters")}`}`;
          return <td key={cell.month}><button type="button" data-state={cell.state} data-count={cell.value ?? undefined} data-strong={cell.state === "observed" && intensity === 100}
            style={{ "--heat-intensity": `${intensity}%` } as CSSProperties} aria-label={description}
            aria-describedby={current?.year === cell.year && current.month === cell.month ? tooltipId : undefined}
            onFocus={() => setActive(cell)} onMouseEnter={() => setActive(cell)}>
            {cell.value == null ? cell.state === "excluded" ? "·" : "—" : number(cell.value)}
          </button></td>;
        })}</tr>)}</tbody>
      </table>
    </div>
    {calendar.length > 8 && <Pager label={say("Phân trang năm quan sát", "Observed years pagination")} start={start} count={Math.min(8, calendar.length - start)} total={calendar.length} size={8} change={setOffset} />}
    <div className="mc-heatmap-legend" aria-label={say("Thang màu heatmap", "Heatmap color scale")}>
      {!!observed.length && <><span>{say("Ít", "Low")} · 0</span>{[10, 22, 35, 50, 100].map((intensity) => <i aria-hidden="true" key={intensity} style={{ background: `color-mix(in srgb,var(--mc-green) ${intensity}%,var(--mc-surface))` }} />)}
      <span>{say("Nhiều", "High")} · {number(maximum)}</span></>}<span>— {say("Thiếu dữ liệu", "Not observed")}</span><span>· {say("Ngoài mùa đang chọn", "Outside selected season")}</span>
    </div>
    <div className="mc-heatmap-description">{current ? <div id={tooltipId} role="tooltip" className="mc-chart-tooltip"><strong>{say("Tháng", "Month")} {current.month}/{current.year}</strong><div><span>{status(current)}</span><b>{current.value == null ? "—" : `${number(current.value)} ${say("lượt", "encounters")}`}</b></div></div> : <p className="mc-muted">{say("Di chuột hoặc dùng bàn phím chọn ô để xem số liệu.", "Hover or focus a cell to inspect an observation.")}</p>}</div>
    <ChartDataDetails stateKey={statePrefix + ":details"} title={say("Số liệu heatmap theo mùa", "Season heatmap observations")}>
      <RecordGrid stateKey={statePrefix + ":rows"} title={say("Số liệu heatmap theo mùa", "Season heatmap observations")} records={calendar.flatMap((year) => year.cells.filter((cell) => cell.state !== "excluded").map((cell) => ({ year: cell.year, month: cell.month, case_count: cell.value, status: status(cell) })))}
        columns={[{ key: "year", label: say("Năm", "Year") }, { key: "month", label: say("Tháng", "Month") }, { key: "case_count", label: say("Lượt bệnh viện", "Hospital encounters") }, { key: "status", label: say("Trạng thái", "Status") }]} exportLabels />
    </ChartDataDetails>
  </div>;
}
