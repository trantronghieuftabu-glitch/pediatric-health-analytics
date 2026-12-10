import { useId } from "react";
import { useSavedState, stateRules as rules } from "../state/screenState";
import { Bar, BarChart, CartesianGrid, Cell, Dot, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Row } from "../network/client";
import { useChartMotion } from "../theme/AdminTheme";
import { useWords } from "../state/locale";
import { Empty } from "../interface/Elements";
import { ChartTooltip, viewportTooltip } from "../interface/ChartTooltip";
import { ChartToolbar, ChartTypeChoice } from "../interface/ChartToolbar";
import { annualViews } from "../interface/ChartDisplay";
import { Plot } from "../interface/Plot";

export const completeYearColor = "var(--mc-success)";
export const partialYearColor = "var(--mc-warning)";

/** Coverage is display metadata; encounter totals and source rows stay untouched. */
export function annualCoverage<T extends Row>(years: T[], monthly: Row[]) {
  return years.map((row) => {
    const supplied = row.month_count;
    let observedMonths: number | undefined;
    if ((typeof supplied === "number" || typeof supplied === "string") && String(supplied).trim() &&
      Number.isInteger(Number(supplied)) && Number(supplied) >= 0 && Number(supplied) <= 12) {
      observedMonths = Number(supplied);
    } else if (Array.isArray(row.months)) {
      observedMonths = new Set(row.months.filter((month) => Number.isInteger(Number(month)) && Number(month) >= 1 && Number(month) <= 12).map(Number)).size;
    } else if (row.is_complete_year === true) {
      observedMonths = 12;
    } else {
      const months = new Set<number>();
      for (const observation of monthly) {
        const period = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(observation.period ?? ""));
        if (period && period[1] === String(row.year) && observation.case_count != null && Number.isFinite(Number(observation.case_count))) months.add(Number(period[2]));
      }
      if (months.size) observedMonths = months.size;
    }
    return { ...row, observedMonths, complete: observedMonths === 12 };
  });
}

export function YearCoverageTooltip({ active, payload, coordinate }: any) {
  const { say, language } = useWords();
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return <ChartTooltip coordinate={coordinate} title={`${say("Năm", "Year")} ${row.year}`} rows={[
    { label: say("Tổng lượt", "Total encounters"), value: row.case_count == null ? "—" : Number(row.case_count).toLocaleString(language === "vi" ? "vi-VN" : "en") },
    { label: say("Trạng thái dữ liệu", "Data coverage"), value: row.observedMonths == null ? say("Chưa rõ độ đầy đủ", "Coverage unknown") : row.complete ? say("Đủ 12 tháng", "Complete: 12 months") : say("Chưa đủ 12 tháng", "Incomplete year") },
    { label: say("Tháng quan sát", "Observed months"), value: row.observedMonths == null ? say("Chưa có thông tin", "Not available") : say(`${row.observedMonths}/12 tháng`, `${row.observedMonths}/12 months`) },
  ]} />;
}

export function AnnualEncounters({ years, monthly }: { years: Row[]; monthly: Row[] }) {
  const { say } = useWords();
  const [view, setView] = useSavedState("annual-chart-view", "column", rules.oneOf(["column","line"]));
  const records = annualCoverage(years, monthly);
  const title = say("Lượt bệnh viện theo năm", "Hospital encounters by year");
  return <Plot title={title} categoryKind="year" scopeIsFinal focusFollowsView records={records}
    dimensions={[{ key: "case_count", label: say("Tổng lượt", "Total encounters") }]}
    toolbar={actions => <ChartToolbar title={title} actions={actions}>
      <ChartTypeChoice title={title} options={annualViews} value={view} change={setView} />
    </ChartToolbar>}
    renderCanvas={expanded => <AnnualCanvas records={records} view={view} title={title} expanded={expanded} />} />;
}

function AnnualCanvas({ records, view, title, expanded }: {
  records: ReturnType<typeof annualCoverage>; view: string; title: string; expanded: boolean;
}) {
  const { say, language } = useWords();
  const legendId = useId();
  const motion = useChartMotion(records.length);
  const color = (row: typeof records[number]) => row.observedMonths == null ? "var(--mc-unknown)" : row.complete ? completeYearColor : partialYearColor;
  const axes = <>
    <CartesianGrid stroke="var(--mc-line)" vertical={false} strokeDasharray="3 5" />
    <XAxis dataKey="year" tickLine={false} axisLine={false} tick={{ fill: "var(--mc-muted)", fontSize: 13 }} dy={8} height={40} />
    <YAxis tickLine={false} axisLine={false} width={80} tickFormatter={(value) => Number(value).toLocaleString(language === "vi" ? "vi-VN" : "en")}
      tick={{ fill: "var(--mc-muted)", fontSize: 13 }} />
    <Tooltip {...viewportTooltip} shared={view === "column" ? false : undefined} content={<YearCoverageTooltip />} cursor={view === "column" ? { fill: "var(--mc-soft)" } : { stroke: "var(--mc-line)" }} />
  </>;
  return <div className="mc-chart-display">
    {!records.length ? <Empty /> : <figure className="mc-plot" aria-label={title} aria-describedby={legendId} style={expanded ? { height: 430 } : undefined}>
      <figcaption className="mc-sr">{title}</figcaption>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        {view === "column" ? <BarChart data={records} margin={{ top: 10, right: 12, left: 0, bottom: 0 }} barCategoryGap="24%">
          {axes}
          <Bar dataKey="case_count" name={say("Tổng lượt", "Total encounters")} maxBarSize={44} radius={[6, 6, 0, 0]} {...motion}>
            {records.map((row, index) => <Cell key={index} fill={color(row)} />)}
          </Bar>
        </BarChart> : <LineChart data={records} margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
          {axes}
          <Line dataKey="case_count" name={say("Tổng lượt", "Total encounters")} type="monotoneX" stroke="var(--mc-muted)" strokeWidth={2.5} connectNulls={false} {...motion}
            dot={(props: any) => props.value == null ? <g key={props.key} /> : <Dot key={props.key} cx={props.cx} cy={props.cy} r={4} fill={color(props.payload)} stroke="var(--mc-surface)" strokeWidth={1.5} />}
            activeDot={(props: any) => <Dot cx={props.cx} cy={props.cy} r={6} fill={color(props.payload)} stroke="var(--mc-surface)" strokeWidth={2} />} />
        </LineChart>}
      </ResponsiveContainer>
    </figure>}
    <ul id={legendId} className="mc-plot-legend" aria-label={say("Trạng thái dữ liệu theo năm", "Yearly data coverage")}>
      <li><i aria-hidden="true" style={{ background: completeYearColor }} />{say("Đủ 12 tháng", "Complete: 12 months")}</li>
      <li><i aria-hidden="true" style={{ background: partialYearColor }} />{say("Chưa đủ 12 tháng", "Incomplete year")}</li>
      {records.some((row) => row.observedMonths == null) && <li><i aria-hidden="true" style={{ background: "var(--mc-unknown)" }} />{say("Chưa rõ độ đầy đủ", "Coverage unknown")}</li>}
    </ul>
  </div>;
}
