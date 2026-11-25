import { useEffect, useId, useRef, useState } from "react";
import { Maximize2, X } from "lucide-react";
import { ResponsiveContainer, CartesianGrid, XAxis, YAxis, Tooltip, BarChart, Bar, ComposedChart, Area, ReferenceDot, Brush } from "recharts";
import { useWords } from "../../state/locale";
import { useSavedState, stateRules as rules } from "../../state/screenState";
import { useChartMotion } from "../../theme/AdminTheme";
import { ChartDataDetails } from "../../interface/ChartDataDetails";
import { ChartTooltip, viewportTooltip, type TooltipPoint } from "../../interface/ChartTooltip";
import { RecordGrid } from "../../interface/RecordGrid";
import type { Row } from "../../network/client";
import type { DiseaseAnalysis, DiseaseView } from "./diseaseApi";
import { DiseaseHeatmaps, DiseasePartitions } from "./DiseaseMatrixCharts";
import { DiseaseProvinceMatrix } from "./DiseaseProvinceMatrix";
import { DiseaseSeasonColumns } from "./DiseaseSeasonColumns";
import { DiseaseComposition } from "./DiseaseComposition";
import { prepareDiseaseChart, yearCoverage, numberText, periodText, observedPeak, type DiseaseSeries } from "./diseaseChartModel";
import "../../interface/chart-focus.css";
export { prepareDiseaseChart } from "./diseaseChartModel";

export function DiseaseChartTooltip({ active, payload, label, series, coordinate }: {
  active?: boolean; payload?: { payload?: Row }[]; label?: string | number; series: DiseaseSeries[]; coordinate?: TooltipPoint;
}) {
  const { say, language } = useWords();
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  return <ChartTooltip coordinate={coordinate} title={periodText(String(label ?? row?.label ?? ""))} unit={say("Số lượt bệnh viện", "Hospital encounters")}
    rows={series.map(s => ({
      label: <><span className="mc-tooltip-code">{s.code}</span>{" · "}<small>{s.label}</small></>,
      color: s.color,
      value: row?.[s.key] == null ? say("Chưa có dữ liệu", "Not observed") : numberText(Number(row[s.key]), language),
    }))} />;
}
function ColumnTick({ x = 0, y = 0, payload }: { x?: number; y?: number; payload?: { value: string } }) {
  const label = String(payload?.value || ""), words = label.split(/\s+/), lines = [""];
  for (const word of words) {
    if ((lines.at(-1)! + word).length > 18 && lines.length < 3) lines.push(word);
    else lines[lines.length - 1] += (lines.at(-1) ? " " : "") + word;
  }
  return <g transform={`translate(${x},${y})`}><title>{label}</title><text textAnchor="middle" fill="var(--mc-muted)" fontSize={12} fontFamily="inherit">
    {lines.map((line, index) => <tspan key={index} x={0} dy={index ? 15 : 15}>{line.length > 23 ? line.slice(0, 22) + "…" : line}</tspan>)}
  </text></g>;
}
function Coverage({ data }: { data: DiseaseAnalysis }) {
  const { say } = useWords();
  const years = yearCoverage(data);
  return years.length > 0 && <ul className="mc-disease-coverage" aria-label={say("Độ phủ tháng trong bộ lọc", "Month coverage in current filters")}>
    {years.map(year => <li key={year.year} data-complete={year.months === 12} title={year.months === 12 ? say("Đủ 12 tháng", "All 12 months") : say("Chưa đủ 12 tháng trong bộ lọc", "Incomplete year in current filters")}><b>{year.year}</b><span>{year.months}/12 {say("tháng", "months")}</span></li>)}
  </ul>;
}
function Legend({ series, view, primary, select }: { series: DiseaseSeries[]; view: DiseaseView; primary: string; select: (code: string) => void }) {
  const { say, language } = useWords();
  return <ul className="mc-disease-legend" aria-label={say("Chú giải mã bệnh", "ICD series legend")}>{series.map(s => <li key={s.code}>
    {view === "trend" ? <button type="button" aria-pressed={primary === s.code} title={`${s.code} · ${s.label}`} onClick={() => select(s.code)}>
      <svg width={24} height={12} aria-hidden="true"><line x1={0} x2={24} y1={6} y2={6} stroke={s.color} strokeWidth={primary === s.code ? 3 : 2} strokeDasharray={s.dash} /></svg>
      <span className="mc-icd-series-identity"><b>{s.code}</b><span>{s.label}</span></span><span className="mc-icd-series-count"><b>{numberText(s.total, language)}</b><small>{say("lượt", "encounters")}</small></span>
    </button> : <span className="mc-disease-legend-item" title={`${s.code} · ${s.label}`}><i style={{ background: s.color }} aria-hidden="true" />
      <span className="mc-icd-series-identity"><b>{s.code}</b><span>{s.label}</span></span><span className="mc-icd-series-count"><b>{numberText(s.total, language)}</b><small>{say("lượt", "encounters")}</small></span></span>}
  </li>)}</ul>;
}
function PeakLabel({ viewBox, text, title }: { viewBox?: { x?: number; y?: number }; text: string; title: string }) {
  const x = viewBox?.x || 0, y = viewBox?.y || 0;
  return <g className="mc-peak-label"><title>{title}</title><rect x={x - 48} y={y - 33} width={96} height={23} rx={6} fill="var(--mc-surface)" stroke="var(--mc-line)" />
    <text x={x} y={y - 18} textAnchor="middle" fill="var(--mc-ink)" fontSize={11}>{text}</text></g>;
}
function CartesianDiseaseChart({ data, title, records, series, primary, expanded }: {
  data: DiseaseAnalysis; title: string; records: Row[]; series: DiseaseSeries[]; primary: string; expanded: boolean;
}) {
  const { say, language } = useWords();
  const trend = data.view === "trend", motion = useChartMotion(records.length * series.length);
  const gradientId = useId().replace(/:/g, "");
  const primarySeries = series.find(s => s.code === primary) || series[0];
  const peak = primarySeries && observedPeak(records, primarySeries.key);
  const minimum = trend ? 0 : Math.max(440, records.length * Math.max(95, series.length * 25));
  const common = { data: records, margin: { top: 38, right: 54, left: 2, bottom: 10 } };
  const axes = <><CartesianGrid stroke="var(--mc-chart-grid)" vertical={false} strokeDasharray="3 6" />
    <XAxis dataKey="label" axisLine={false} tickLine={false} minTickGap={26} interval={trend ? undefined : 0} height={trend ? 36 : 66}
      tick={trend ? { fontSize: 12, fill: "var(--mc-muted)", fontFamily: "inherit" } : <ColumnTick />} tickFormatter={periodText} />
    <YAxis width={65} axisLine={false} tickLine={false} allowDecimals={false} tick={{ fontSize: 12, fill: "var(--mc-muted)", fontFamily: "inherit" }} tickFormatter={v => numberText(Number(v), language)} />
    <Tooltip {...viewportTooltip} filterNull={false} cursor={trend ? { stroke: "var(--mc-muted)", strokeDasharray: "3 4" } : { fill: "var(--mc-soft)" }} content={<DiseaseChartTooltip series={series} />} />
  </>;
  return <div className="mc-disease-cartesian-scroll" tabIndex={minimum > 440 ? 0 : undefined} aria-label={say("Vùng biểu đồ; cuộn ngang nếu cần", "Chart area; scroll horizontally if needed")}>
    <figure className="mc-disease-canvas" aria-label={title} data-chart-kind={trend ? "gradient-area" : "columns"} style={{ minWidth: minimum, height: expanded ? 460 : 330 }}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>{trend ? <ComposedChart {...common} accessibilityLayer>{axes}
        <defs>{series.map(s => <linearGradient key={s.key} id={`${gradientId}-${s.key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={s.color} stopOpacity={s.code === primary ? 0.22 : 0.07} /><stop offset="100%" stopColor={s.color} stopOpacity={0.01} /></linearGradient>)}</defs>
        {series.map(s => <Area key={s.key} dataKey={s.key} name={`${s.code} · ${s.label}`} stroke={s.color} type="monotoneX" connectNulls={false}
          fill={`url(#${gradientId}-${s.key})`} fillOpacity={1}
          strokeWidth={s.code === primary ? 3 : 1.7} strokeOpacity={s.code === primary ? 1 : 0.62} strokeDasharray={s.dash}
          dot={s.code === primary && records.length <= 72 ? { r: 2.7, stroke: "var(--mc-surface)", strokeWidth: 1.5 } : false} activeDot={{ r: 5, stroke: "var(--mc-surface)", strokeWidth: 2 }} {...motion} />)}
        {peak && <ReferenceDot className="mc-trend-peak" x={String(peak.label)} y={Number(peak[primarySeries.key])} r={5.5} fill={primarySeries.color} stroke="var(--mc-surface)" strokeWidth={2}
          label={<PeakLabel text={`${say("Đỉnh", "Peak")} ${numberText(Number(peak[primarySeries.key]), language)}`} title={`${primarySeries.code} · ${periodText(String(peak.label))} · ${peak[primarySeries.key]}`} />} />}
        {expanded && records.length > 12 && <Brush dataKey="label" height={26} stroke="var(--mc-accent)" fill="var(--mc-surface)" tickFormatter={periodText} />}
      </ComposedChart> : <BarChart {...common} accessibilityLayer barGap={3} barCategoryGap="28%">{axes}
        {series.map(s => <Bar key={s.key} dataKey={s.key} name={`${s.code} · ${s.label}`} fill={s.color} radius={[5,5,0,0]} maxBarSize={38} {...motion} />)}
      </BarChart>}</ResponsiveContainer>
      <figcaption className="mc-sr">{say("Số lượt đã ghi nhận, không phải xác suất mắc bệnh.", "Recorded encounters, not individual disease probability.")}</figcaption>
    </figure>
  </div>;
}
type AreaView = "bubble-matrix" | "treemap";
function AreaChartChoice({ value, change }: { value: AreaView; change: (value: AreaView) => void }) {
  const { say } = useWords();
  return <label className="mc-chart-choice"><span className="mc-sr">{say("Kiểu biểu đồ khu vực", "Area chart type")}</span><select value={value} onChange={e => change(e.target.value as AreaView)}><option value="bubble-matrix">{say("Ma trận vòng tròn", "Bubble Matrix")}</option><option value="treemap">Treemap</option></select></label>;
}
function ChartContent({ data, title, expanded, primary, choose, areaView }: {
  data: DiseaseAnalysis; title: string; expanded: boolean; primary: string; choose: (code: string) => void; areaView: AreaView;
}) {
  const { say } = useWords();
  const { records, series } = prepareDiseaseChart(data, say("Chưa xác định", "Unspecified"));
  const matrix = ["monthly", "gender", "areas"].includes(data.view);
  const composition = ["seasonal", "trend"].includes(data.view) && series.length > 1;
  return <div className={`mc-disease-chart ${composition ? "mc-disease-comparison-layout" : "mc-disease-matrix-layout"}`}>
    <div className="mc-disease-chart-main">
    {["seasonal", "trend"].includes(data.view) && <Coverage data={data} />}
    {data.view === "seasonal" ? <DiseaseSeasonColumns data={data} series={series} /> : data.view === "monthly" ? <DiseaseHeatmaps data={data} records={records} series={series} /> :
      data.view === "areas" && areaView === "bubble-matrix" ? <DiseaseProvinceMatrix data={data} series={series} /> :
      data.view === "gender" || data.view === "areas" ? <DiseasePartitions data={data} series={series} /> :
        <CartesianDiseaseChart data={data} title={title} records={records} series={series} primary={primary} expanded={expanded} />}
    {!matrix && <Legend series={series} view={data.view} primary={primary} select={choose} />}
    </div>
    {composition && <DiseaseComposition data={data} />}
  </div>;
}
function ExpandedDiseaseChart({ data, title, primary, choose, close, areaView, setAreaView }: {
  data: DiseaseAnalysis; title: string; primary: string; choose: (code: string) => void; close: () => void; areaView: AreaView; setAreaView: (value: AreaView) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), id = useId();
  const { say } = useWords();
  useEffect(() => { const previous = document.activeElement as HTMLElement | null, node = dialog.current!;
    node.showModal(); node.querySelector<HTMLButtonElement>("button")?.focus();
    return () => { node.close(); previous?.focus(); };
  }, []);
  return <dialog className="mc-modal mc-chart-focus mc-disease-focus" ref={dialog} aria-labelledby={id} onCancel={e => { e.preventDefault(); close(); }}>
    <header><h2 id={id}>{title}</h2><button type="button" aria-label={say("Đóng biểu đồ", "Close chart")} onClick={close}><X size={20} /></button></header>
    <div className="mc-modal-body mc-focus-content">{data.view === "areas" && <div className="mc-disease-chart-tools"><AreaChartChoice value={areaView} change={setAreaView} /></div>}<ChartContent data={data} title={title} primary={primary} choose={choose} expanded areaView={areaView} />
      <ChartDataDetails title={say("Dữ liệu biểu đồ", "Chart data")} stateKey="icd-visual-v3:table">
        <RecordGrid<Row> title={say("Dữ liệu biểu đồ", "Chart data")} stateKey="icd-visual-v3:rows" records={data.rows.map(row => ({ ...row, category: row.category || say("Chưa xác định", "Unspecified") }))}
          columns={[{ key: "icd_code", label: "ICD" }, ...(data.view === "seasonal" ? [{ key: "year", label: say("Năm", "Year") }] : []),
            { key: "category", label: say("Phân loại / kỳ", "Category / period") }, ...(data.view === "areas" ? [{ key: "area_name", label: say("Địa phương", "Province") }] : []),
            { key: "encounters", label: say("Số lượt", "Encounters") }]} />
      </ChartDataDetails>
    </div>
  </dialog>;
}
export function DiseaseChart({ data, title }: { data: DiseaseAnalysis; title: string }) {
  const { say } = useWords();
  const [expanded, expand] = useState(false);
  const [areaView, setAreaView] = useSavedState<AreaView>("icd-area-chart:v1", "bubble-matrix", rules.oneOf(["bubble-matrix", "treemap"]));
  const [chosen, choose] = useSavedState("icd-visual-v3:primary", "", rules.text(50));
  const primary = data.diseases.some(d => d.icd_code === chosen) ? chosen : data.diseases[0]?.icd_code || "";
  return <div className="mc-disease-visual-system">
    <div className="mc-disease-chart-tools"><span>{say("Đơn vị: lượt", "Unit: encounters")}</span>
      {data.view === "areas" && <AreaChartChoice value={areaView} change={setAreaView} />}
      <button type="button" aria-label={`${say("Phóng to", "Expand chart")} · ${title}`} onClick={() => expand(true)}><Maximize2 size={15} />{say("Mở rộng biểu đồ", "Expand chart")}</button>
    </div>
    <ChartContent data={data} title={title} primary={primary} choose={choose} expanded={false} areaView={areaView} />
    {expanded && <ExpandedDiseaseChart data={data} title={title} primary={primary} choose={choose} areaView={areaView} setAreaView={setAreaView} close={() => expand(false)} />}
  </div>;
}
