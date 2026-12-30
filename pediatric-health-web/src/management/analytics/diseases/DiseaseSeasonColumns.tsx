import { useId } from "react";
import { ResponsiveContainer, BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, LabelList } from "recharts";
import type { DiseaseAnalysis } from "./diseaseApi";
import { useWords } from "../../state/locale";
import { useChartMotion } from "../../theme/AdminTheme";
import { ChartTooltip, viewportTooltip } from "../../interface/ChartTooltip";
import { numberText, type DiseaseSeries } from "./diseaseChartModel";
import type { Row } from "../../network/client";

export function seasonColumns(data: DiseaseAnalysis, unknown: string) {
  const codes = new Map(data.diseases.map((d, i) => [d.icd_code, `d${i}`]));
  const rows = new Map<string, Row>();
  for (const item of data.rows) {
    const year = item.year == null ? unknown : String(item.year), season = item.category || unknown, label = `${year} · ${season}`;
    const row = rows.get(label) || { label, year, season, total: 0, ...Object.fromEntries([...codes.values()].map(key => [key, null])) };
    const key = codes.get(item.icd_code)!;
    row[key] = Number(row[key] || 0) + item.encounters; row.total = Number(row.total) + item.encounters; rows.set(label, row);
  }
  return [...rows.values()].sort((a, b) => String(a.year).localeCompare(String(b.year), undefined, { numeric: true }) || String(a.season).localeCompare(String(b.season)));
}
export function DiseaseSeasonColumns({ data, series, grouped = false }: { data: DiseaseAnalysis; series: DiseaseSeries[]; grouped?: boolean }) {
  const { say, language } = useWords(), uid = useId().replace(/:/g, "");
  const rows = seasonColumns(data, say("Chưa xác định", "Unspecified")), motion = useChartMotion(rows.length * series.length);
  return <figure className="mc-disease-canvas mc-season-columns" aria-label={say("Số lượt theo mùa và năm", "Encounters by season and year")} data-chart-kind={grouped ? "season-grouped" : "season-stacked"}>
    <div className="mc-disease-cartesian-scroll"><div style={{ minWidth: Math.max(450, rows.length * 80), height: 330 }}><ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <BarChart data={rows} margin={{ top: 28, right: 16, bottom: 14, left: 2 }} barCategoryGap="24%" accessibilityLayer>
        <defs>{series.map((s, i) => <pattern key={s.key} id={`${uid}-${s.key}`} width={6 + i} height={6 + i} patternUnits="userSpaceOnUse">
          <rect width="100%" height="100%" fill={s.color} /><path d={`M0 0 L${6 + i} ${6 + i}`} stroke="var(--mc-surface)" strokeOpacity={0.24} /></pattern>)}</defs>
        <CartesianGrid vertical={false} stroke="var(--mc-chart-grid)" strokeDasharray="3 5" />
        <XAxis dataKey="label" axisLine={false} tickLine={false} height={50} interval={0} tick={({ x, y, payload }) => {
          const row = rows.find(row => row.label === payload.value);
          return <text x={x} y={y} textAnchor="middle" fill="var(--mc-muted)" fontSize={11}><tspan x={x} dy={15}>{String(row?.season)}</tspan><tspan x={x} dy={16} fontWeight={500}>{String(row?.year)}</tspan></text>;
        }} />
        <YAxis width={60} allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "var(--mc-muted)" }} tickFormatter={v => numberText(Number(v), language)} />
        <Tooltip {...viewportTooltip} filterNull={false} cursor={{ fill: "var(--mc-soft)" }} content={({ active, payload, label, coordinate }) => {
          if (!active || !payload?.length) return null;
          const row = payload[0].payload;
          return <ChartTooltip coordinate={coordinate} title={label} unit={say("lượt", "encounters")} total={numberText(row.total, language)}
            rows={series.map(s => ({ label: s.code, color: s.color, value: row[s.key] == null ? say("Chưa ghi nhận", "Not recorded") : numberText(row[s.key], language) }))} />;
        }} />
        {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.code} stackId={grouped ? undefined : "ICD"} fill={s.color} maxBarSize={52} {...motion}>
          {rows.map(row => <Cell key={String(row.label)} fill={String(row.season).toLowerCase() === "mùa mưa" ? `url(#${uid}-${s.key})` : s.color} />)}
          {!grouped && i === series.length - 1 && <LabelList position="top" valueAccessor={(row: Row) => row.total} formatter={v => numberText(Number(v), language)} fill="var(--mc-ink)" fontSize={11} />}
        </Bar>)}
      </BarChart>
    </ResponsiveContainer></div></div>
    <figcaption className="mc-season-key">{say("Mùa mưa: vạch chéo · Màu: mã ICD", "Rainy season: hatched · Color: ICD")}</figcaption>
  </figure>;
}
