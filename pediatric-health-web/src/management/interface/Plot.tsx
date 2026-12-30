import { useId, useMemo, useRef, useState } from "react";
import {
  ResponsiveContainer, CartesianGrid, XAxis, YAxis, Tooltip, Legend, LabelList, Treemap, Brush,
  LineChart, Line, AreaChart, Area, ComposedChart, BarChart, Bar, Cell, ReferenceLine,
} from "recharts";
import { Donut } from "./Donut";
import { ChartTooltip as TooltipPanel, viewportTooltip, type TooltipPoint } from "./ChartTooltip";
import { Maximize2 } from "lucide-react";
import { ChartFocusDialog } from "./ChartFocusDialog";
import type { PlotProps } from "./chartTypes";
import { useChartMotion } from "../theme/AdminTheme";
import type { Row } from "../network/client";
import { useWords } from "../state/locale";
import { useSavedState, stateRules as rules } from "../state/screenState";
import { Empty } from "./Elements";
import { SmallMultiples } from "./SmallMultiples";
import { PackedBubble } from "./PackedBubble";
import { calendarRecords, chartCategory, chartLimit, timeCategory } from "./chartPolicy";
import { PdfChartExport } from "../reporting/PdfChartExport";
import { displayCell } from "./RecordGrid";
import { exactDecimal, pdfCategory, pdfChartText, pdfDiseaseName, pdfLabel, pdfTitle, pdfValue } from "../reporting/pdfLabels";

export const palette = [
  "var(--mc-chart-series-1, var(--mc-chart-green))", "var(--mc-chart-series-2, var(--mc-chart-blue))", "var(--mc-chart-series-3, var(--mc-chart-teal))",
  "var(--mc-chart-series-4, var(--mc-chart-purple))", "var(--mc-chart-series-5, var(--mc-chart-amber))", "var(--mc-chart-series-6, var(--mc-chart-rose))", "var(--mc-chart-series-7, var(--mc-chart-yellow))",
];
const shorten = (value: unknown, max = 20) => {
  const text = String(value ?? "");
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
};
export function chartLabel(value: unknown, language: "vi" | "en") {
  const text = String(value ?? "");
  const parts = text.split(/\s+[-–—]\s+/);
  const vietnamese = /[À-ỹ]/u;
  if (parts.length > 1 && vietnamese.test(parts[0]) && !vietnamese.test(parts.slice(1).join(" ")))
    return language === "vi" ? parts[0] : parts.slice(1).join(" - ");
  return text;
}
export const categoryColor = (label: unknown) => {
  let hash = 0;
  for (const character of String(label)) hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
  return palette[hash % palette.length];
};
type SeriesInk = { color: string; dash?: string };
const linePatterns = [undefined, "7 4", "2 4", "9 3 2 3", "4 3", "12 5", "2 3 2 6"];
// Keep a disease's visual identity when other series are focused, hidden or removed.
// Prefer unused colors; only introduce dash patterns once the palette is occupied.
export function assignLineInks(labels: string[], registry: Map<string, SeriesInk>) {
  for (const label of [...labels].sort()) {
    if (registry.has(label)) continue;
    const preferred = palette.indexOf(categoryColor(label));
    let slot = 0;
    let ink: SeriesInk;
    do {
      ink = { color: palette[(preferred + slot) % palette.length], dash: linePatterns[Math.floor(slot / palette.length) % linePatterns.length] };
      slot++;
    } while (slot <= palette.length * linePatterns.length && [...registry.values()].some((used) => used.color === ink.color && used.dash === ink.dash));
    registry.set(label, ink);
  }
  return registry;
}
const numberLabel = (value: unknown) => value == null ? "—" : Number(value).toLocaleString("vi-VN", { maximumFractionDigits: 3 });
function CategoryTick({ x = 0, y = 0, payload, language, maxLine = 18, maxChars = 19, fontSize = 13 }: any) {
  const full = String(payload?.value ?? "");
  const label = chartLabel(full, language);
  const words = label.split(/\s+/);
  const lines: string[] = [""];
  for (const word of words) {
    const current = lines.length - 1;
    if (lines[current] && (lines[current] + " " + word).length > maxLine && lines.length < 2) lines.push(word);
    else lines[current] += (lines[current] ? " " : "") + word;
  }
  const rendered = lines.map((line) => shorten(line, maxChars));
  return <g transform={`translate(${x},${y})`}>{rendered.join(" ") !== full && <title>{full}</title>}
    <text textAnchor="end" fill="var(--mc-ink)" fontSize={fontSize} fontFamily="inherit">
      {rendered.map((line, index) => <tspan key={index} x="-8" dy={index === 0 ? (lines.length > 1 ? -4 : 4) : 14}>{line}</tspan>)}
    </text>
  </g>;
}
function ChartValues({ title, records, dimensions, language }: { title: string; records: Row[]; dimensions: { key: string; label: string; unit?: string }[]; language: "vi" | "en" }) {
  return <table className="mc-sr" aria-label={`${title} · ${language === "vi" ? "Số liệu" : "Values"}`}>
    <thead><tr><th>{language === "vi" ? "Nhóm" : "Group"}</th>{dimensions.map((item) => <th key={item.key}>{item.label}</th>)}</tr></thead>
    <tbody>{records.map((record, index) => <tr key={index}><td title={String(record.label)}>{chartLabel(record.label, language)}</td>
      {dimensions.map((item) => <td key={item.key}>{numberLabel(record[item.key])}{record[item.key] == null ? "" : item.unit}</td>)}
    </tr>)}</tbody>
  </table>;
}
function TreemapTile({ x = 0, y = 0, width = 0, height = 0, depth, index = 0, label, name, value, language }: any) {
  if (depth !== 1) return <g />;
  const caption = label ?? name;
  const color = categoryColor(caption ?? index);
  return <g>
    <title>{String(caption)} · {numberLabel(value)}</title>
    <rect x={x + 2} y={y + 2} width={Math.max(0, width - 4)} height={Math.max(0, height - 4)} rx="8"
      fill={`color-mix(in srgb, ${color} 21%, var(--mc-surface, white))`} stroke="var(--mc-surface, white)" strokeWidth="2" />
    {width > 86 && height > 48 && <text x={x + 12} y={y + 24} fill="var(--mc-ink)" fontSize="13" fontWeight="400">
      {shorten(chartLabel(caption, language), Math.max(8, Math.floor((width - 24) / 7)))}
      {height > 68 && <tspan x={x + 12} dy="24" fontWeight="500">{numberLabel(value)}</tspan>}
    </text>}
  </g>;
}
type PlotTooltipEntry = { name?: string | number; color?: string; unit?: string; value?: unknown; hide?: boolean; payload?: Row };
type PlotTooltipProps = {
  active?: boolean;
  payload?: PlotTooltipEntry[];
  label?: string | number;
  coordinate?: TooltipPoint;
  fields?: PlotProps["tooltipFields"];
  counts?: boolean;
  stacked?: boolean;
  color?: (row?: Row) => string;
};

export function ChartTooltip({ active, payload, label, fields, coordinate, counts, stacked, color }: PlotTooltipProps) {
  const { say } = useWords();
  const items = payload?.filter(item => !item.hide);
  if (!active || !items?.length) return null;
  const row = items[0].payload;
  const sharedUnit = items.every(item => item.unit === items[0].unit) ? items[0].unit : undefined;
  const unit = sharedUnit?.trim() || (counts ? say("lượt", "encounters") : undefined);
  const observed = stacked ? items.map(item => item.value).filter((value): value is number => typeof value === "number" && Number.isFinite(value)) : [];
  return <TooltipPanel coordinate={coordinate} title={String(label ?? items[0].name ?? "")} unit={unit}
    metadata={fields?.map(field => ({ label: field.label, value: String(row?.[field.key] ?? "—") }))}
    rows={items.map(item => ({
      label: item.name,
      color: color?.(item.payload) || (typeof item.payload?.fill === "string" ? item.payload.fill : item.color),
      value: (fields || counts) && item.value == null ? say("Chưa có số liệu", "Not observed") : numberLabel(item.value),
      unit: item.value == null || sharedUnit ? undefined : item.unit,
    }))}
    total={observed.length ? numberLabel(observed.reduce((sum, value) => sum + value, 0)) : undefined}
  />;
}
function ChartLegend({ payload, interactive, hidden, toggle, inks }: {
  payload?: any[];
  interactive: boolean;
  hidden: string[];
  toggle: (label: string) => void;
  inks: Map<string, SeriesInk>;
}) {
  const { language } = useWords();
  return <ul className="mc-plot-legend">
    {payload?.map((entry) => <li key={entry.dataKey || entry.value}>
      {interactive ? <button type="button" aria-pressed={!hidden.includes(entry.value)}
        title={String(entry.value)} onClick={() => toggle(entry.value)}>
        <svg width="24" height="12" aria-hidden="true"><line x1="0" y1="6" x2="24" y2="6" stroke={hidden.includes(entry.value) ? "var(--mc-muted)" : entry.color} strokeWidth="2.5" strokeDasharray={inks.get(entry.value)?.dash} /></svg>
        <span>{chartLabel(entry.value, language)}</span>
      </button> : <><i style={{ background: entry.color }} aria-hidden="true" />{chartLabel(entry.value, language)}</>}
    </li>)}
  </ul>;
}
export function Plot(props: PlotProps) {
  const { say } = useWords();
  const [focused, setFocused] = useState(false);
  const inks = useRef(new Map<string, SeriesInk>());
  if (["line", "small-multiples"].includes(props.mode || "line")) assignLineInks(props.dimensions.map((item) => item.label), inks.current);
  const category = chartCategory(props), temporal = timeCategory(category);
  const limit = chartLimit(props.previewLimit);
  const wholeComposition = props.mode === "packed-bubble" || props.allowedModes?.includes("packed-bubble");
  const records = useMemo(() => calendarRecords(props), [props.records, props.categoryKind, props.dimensions]);
  const preview = props.scopeIsFinal || props.mode === "donut" || wholeComposition || temporal || category === "fixed" ? records : records.slice(0, limit);
  const dimensions = !props.scopeIsFinal && temporal && props.seriesKind !== "year" && props.mode !== "small-multiples" ? props.dimensions.slice(0, 10) : props.dimensions;
  const complex = props.focusFollowsView && records.length > 0 || records.length > limit || props.scopeIsFinal && category === "disease" || props.dimensions.length > 1 || props.diverging || props.mode === "combo";
  const full = { ...props, seriesInks: inks.current };
  return <div className="mc-chart-shell">
    {props.toolbar ? props.toolbar({ expand: () => setFocused(true), canExpand: Boolean(complex) }) : complex && <div className="mc-chart-actions">
      {(preview.length < props.records.length || dimensions.length < props.dimensions.length) && <small>{say("Bản xem gọn · mở chi tiết để xem đủ dữ liệu", "Compact view · open details for all observations")}</small>}
      <button type="button" aria-label={`${say("Phóng to", "Expand chart")} · ${props.title}`} onClick={() => setFocused(true)}><Maximize2 size={16} />{say("Xem chi tiết", "View details")}</button>
    </div>}
    <PlotExportCanvas plot={{ ...full, records: preview, dimensions }} />
    {focused && <ChartFocusDialog plot={full} close={() => setFocused(false)}
      renderChart={options => <PlotExportCanvas plot={options} expanded />} />}
  </div>;
}
function PlotExportCanvas({ plot, expanded = false }: {
  plot: PlotProps; expanded?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const { say, language } = useWords();
  const measures = plot.dimensions.map(item => item.label + (item.unit ? ` (${item.unit.trim()})` : "")).join(" · ");
  const printedMeasures = plot.dimensions.map(item => pdfLabel(item.label, language));
  const caption = plot.pdfContext?.caption ?? (printedMeasures.length === 1 ? printedMeasures[0] : undefined);
  const description = [plot.scopeLabel, measures, say(`${plot.records.length} mục hiển thị`, `${plot.records.length} displayed items`)].filter(Boolean).join(" · ");
  const title = plot.pdfTitle ?? pdfTitle(plot.title, language);
  const rowLabel = (row: Row) => {
    const label = String(row.label ?? "");
    const disease = typeof row.disease_group === "string" ? row.disease_group : (plot.categoryKind === "disease" ? label : undefined);
    if (!disease || !label.startsWith(disease)) return pdfCategory(label, language);
    const identity = {
      icdCode: typeof row.icd_code === "string" ? row.icd_code : undefined,
      groupCode: row.report_group_code != null ? String(row.report_group_code)
        : row.disease_group_id != null ? String(row.disease_group_id)
        : row.group_id != null ? String(row.group_id) : undefined,
    };
    return pdfDiseaseName(disease, language, undefined, identity) + pdfCategory(label.slice(disease.length), language).replace(/^·/, " ·");
  };
  const formatText = pdfChartText(language, [
    ...plot.records.map(row => [chartLabel(row.label, language), rowLabel(row)] as const),
    ...plot.dimensions.map((item, index) => [chartLabel(item.label, language),
      plot.seriesKind === "disease" ? pdfDiseaseName(item.label, language) : printedMeasures[index]] as const),
  ]);
  return <div className="graduation-chart-content">
    {plot.pdfExport !== false && <PdfChartExport root={root} title={title} description={caption} imageDescription={description}
      permission={plot.pdfPermission} formatText={formatText} filters={plot.pdfContext?.filters} notes={plot.pdfContext?.notes}
      audience={plot.pdfContext?.audience} includeValues={plot.pdfExactValues} dataSource={plot.pdfSource}
      identity={[plot.mode, JSON.stringify(plot.records.map(row => [row.label, ...plot.dimensions.map(dimension => row[dimension.key])])), measures]}
      table={() => {
        if (plot.renderCanvas) return undefined;
        const formatRows = (rows: Row[]) => rows.map(row => [rowLabel(row), ...plot.dimensions.map(dimension => {
          const value = row[dimension.key];
          return plot.pdfExactValues && typeof value === "number" && Number.isFinite(value) ? exactDecimal(value, language) : pdfValue(value, dimension.key, language);
        })]);
        return { title: say("Số liệu biểu đồ", "Chart values"),
          columns: [plot.pdfExactValues ? say("Yếu tố", "Factor") : say("Nhóm / kỳ", "Category / period"), ...plot.dimensions.map(item => formatText(chartLabel(item.label, language)))],
          numeric: plot.dimensions.map((_, index) => index + 1),
          page: formatRows(plot.records), total: plot.records.length,
          rows: async limit => formatRows(plot.records.slice(0, limit)),
          slice: async (offset, limit) => ({
            rows: formatRows(plot.records.slice(offset, offset + limit)),
            total: plot.records.length,
          }) };
      }}
      enabled={plot.records.length > 0 && plot.dimensions.length > 0} />}
    <div ref={root} className="graduation-chart-target">{plot.renderCanvas?.(expanded) ?? <PlotCanvas {...plot} />}</div>
  </div>;
}
function PlotCanvas({
  records, dimensions, mode = "line", title, scopeLabel, stateKey, horizontal = false, verticalStack = false, showAllTicks = false, diverging = false, showLegend = true, colorByCategory = false, percentage = false, interactiveRange = false, seriesInks, animate = true, tooltipFields, categoryKind, seriesKind, donutLegend,
}: PlotProps) {
  const { say, language } = useWords();
  const [hiddenSeries, setHiddenSeries] = useSavedState<string[]>(`legend:${stateKey || title}`, [], rules.strings());
  const lineInks = useRef(seriesInks || new Map<string, SeriesInk>());
  const gradientId = useId().replace(/:/g, "");
  const configuredMotion = useChartMotion(records.length * dimensions.length);
  const motion = { ...configuredMotion, isAnimationActive: configuredMotion.isAnimationActive && animate };
  const interactiveLegend = mode === "line" && dimensions.length > 1;
  if (mode === "line") assignLineInks(dimensions.map((dimension) => dimension.label), lineInks.current);
  const seriesColor = (dimension: typeof dimensions[number], index: number) => dimension.color ||
    (mode === "line" ? lineInks.current.get(dimension.label)!.color : palette[index % palette.length]);
  if (!records.length) return <Empty />;
  if (mode === "packed-bubble") return <PackedBubble records={records} field={dimensions[0].key} title={title} scope={scopeLabel}
    color={categoryColor} displayLabel={label => chartLabel(label, language)} showLegend={showLegend} />;
  if (mode === "small-multiples") return <SmallMultiples stateKey={stateKey} records={records} dimensions={dimensions} title={title} inks={seriesInks} animate={animate} interactiveRange={interactiveRange} />;
  if (mode === "donut" && !records.some((row) => Number(row[dimensions[0].key]) > 0))
    return <Empty>{say("Chưa có giá trị dương để biểu diễn tỷ trọng.", "No positive observations to display as a composition.")}</Empty>;
  if (mode === "donut") return <Donut records={records} valueKey={dimensions[0].key} title={title}
    formatLabel={value => chartLabel(value, language)} unit={dimensions[0].unit}
    legend={showLegend ? donutLegend : false} fields={tooltipFields} animate={animate} />;
  const counts = !percentage && (seriesKind != null || mode === "stacked");
  const normalizedStack = percentage && verticalStack && mode === "stacked";
  const chartRecords = normalizedStack ? records.map(row => {
    const values = dimensions.map(({ key }) => row[key]);
    const total = values.every(value => value != null && Number.isFinite(Number(value)) && Number(value) >= 0)
      ? values.reduce<number>((sum, value) => sum + Number(value), 0) : 0;
    return { ...row, ...Object.fromEntries(dimensions.map(({ key }, index) => [key, total ? Number(values[index]) / total * 100 : null])) };
  }) : records;
  const categoryInk = colorByCategory ? (row?: Row) => categoryColor(row?.label) : undefined;
  if (horizontal) {
    const shown = records;
    return <div className="mc-chart-block">
      <figure aria-label={title} className="mc-ranked-plot" style={{ height: Math.max(240, shown.length * 44 + 56) }}>
        <figcaption className="mc-sr">{title}</figcaption>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart data={shown} layout="vertical" margin={{ top: 8, right: 80, left: 8, bottom: 12 }} barCategoryGap="38%">
            <CartesianGrid stroke="var(--mc-chart-grid, var(--mc-line))" horizontal={false} strokeDasharray="3 5" />
            <XAxis type="number" domain={percentage ? [0, 100] : [0, "auto"]} allowDataOverflow={false} tickCount={4}
              tickFormatter={(value) => `${numberLabel(value)}${percentage ? "%" : ""}`} axisLine={false} tickLine={false}
              tick={{ fill: "var(--mc-muted)", fontSize: 13 }} />
            <YAxis type="category" dataKey="label" width={196} interval={0} tickLine={false} axisLine={false}
              tick={<CategoryTick language={language} maxLine={24} maxChars={26} fontSize={12} />} />
            <Tooltip {...viewportTooltip} filterNull={!tooltipFields?.length} content={<ChartTooltip fields={tooltipFields} color={categoryInk} />} cursor={{ fill: "var(--mc-soft)" }} />
            <Bar dataKey={dimensions[0].key} name={dimensions[0].label} unit={dimensions[0].unit} maxBarSize={18} radius={[0, 5, 5, 0]} {...motion}>
              {shown.map((record, index) => <Cell key={index} fill={colorByCategory ? categoryColor(record.label) : palette[0]} />)}
              <LabelList dataKey={dimensions[0].key} position="right" offset={10}
                formatter={(value: any) => `${numberLabel(value)}${value == null ? "" : dimensions[0].unit || ""}`}
                fill="var(--mc-ink)" fontSize={13} fontWeight={400} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
        <ChartValues title={title} records={shown} dimensions={dimensions} language={language} />
      </figure>
    </div>;
  }
  if (mode === "treemap") {
    const positive = records.filter((row) => row[dimensions[0].key] != null && Number.isFinite(Number(row[dimensions[0].key])) && Number(row[dimensions[0].key]) > 0);
    if (!positive.length) return <Empty>{say("Chưa có giá trị dương để biểu diễn diện tích.", "No positive observations to display as areas.")}</Empty>;
    return <figure aria-label={title} className="mc-plot mc-treemap-plot">
      <figcaption className="mc-sr">{title}</figcaption>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <Treemap data={positive} dataKey={dimensions[0].key} nameKey="label" aspectRatio={1.6}
          {...motion} isUpdateAnimationActive={motion.isAnimationActive} content={<TreemapTile language={language} />}>
          <Tooltip {...viewportTooltip} filterNull={!tooltipFields?.length} content={<ChartTooltip fields={tooltipFields} color={categoryInk} />} />
        </Treemap>
      </ResponsiveContainer>
      <ChartValues title={title} records={records} dimensions={dimensions} language={language} />
    </figure>;
  }
  const axisNumber = (value: number) => new Intl.NumberFormat(language === "vi" ? "vi-VN" : "en", { maximumFractionDigits: 2 }).format(value);
  const horizontalSeries = mode === "grouped" || mode === "stacked" && !verticalStack || mode === "lollipop";
  const visible = records;
  const legend = <Legend iconSize={9} content={<ChartLegend interactive={interactiveLegend} hidden={hiddenSeries} inks={lineInks.current}
    toggle={(label) => setHiddenSeries((hidden) => hidden.includes(label) ? hidden.filter((item) => item !== label) : [...hidden, label])} />} />;
  const axes = <>
    <CartesianGrid stroke="var(--mc-chart-grid, var(--mc-line))" vertical={false} strokeDasharray="3 5" />
    <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} interval={showAllTicks ? 0 : undefined} tickFormatter={(value) => shorten(chartLabel(value, language))} tick={{ fill: "var(--mc-muted)", fontSize: "var(--mc-type-chart)" }} dy={8} height={40} />
    <YAxis tickLine={false} axisLine={false} width={80} domain={percentage ? [0, 100] : undefined}
      tickFormatter={value => `${axisNumber(value)}${percentage ? "%" : ""}`} tick={{ fill: "var(--mc-muted)", fontSize: "var(--mc-type-chart)" }} />
    <Tooltip {...viewportTooltip} filterNull={!tooltipFields?.length && !counts} content={<ChartTooltip fields={tooltipFields} counts={counts} stacked={!percentage && verticalStack && mode === "stacked"}
      color={mode === "bar" && dimensions.length === 1 ? categoryInk : undefined} />} cursor={mode === "bar" ? { fill: "var(--mc-soft)" } : { stroke: "var(--mc-line)" }} />
    {showLegend && legend}
    {interactiveRange && <Brush dataKey="label" height={24} stroke="var(--mc-green)" fill="var(--mc-surface)" travellerWidth={8} tickFormatter={(value) => String(value)} />}
  </>;
  const chart = horizontalSeries ? <BarChart data={visible} layout="vertical" margin={{ top: 12, right: 28, bottom: 8, left: 8 }} barCategoryGap="24%">
    <CartesianGrid stroke="var(--mc-chart-grid, var(--mc-line))" horizontal={false} strokeDasharray="3 5" />
    <XAxis type="number" tickFormatter={axisNumber} tickLine={false} axisLine={false} tick={{ fill: "var(--mc-muted)", fontSize: "var(--mc-type-chart)" }} />
    <YAxis type="category" dataKey="label" width={224} interval={0} tickLine={false} axisLine={false}
      tick={<CategoryTick language={language} maxLine={28} maxChars={30} fontSize={12} />} />
    <Tooltip {...viewportTooltip} filterNull={!tooltipFields?.length && mode !== "stacked"}
      content={<ChartTooltip fields={tooltipFields} stacked={mode === "stacked"} counts={counts} color={mode === "lollipop" ? categoryInk : undefined} />} cursor={{ fill: "var(--mc-soft)" }} />
    {showLegend && legend}
    {dimensions.map((dimension, index) => <Bar
      key={dimension.key} dataKey={dimension.key} name={dimension.label} unit={dimension.unit}
      fill={dimension.color || palette[index % palette.length]} maxBarSize={mode === "grouped" ? 12 : 20}
      stackId={mode === "stacked" ? "observed-counts" : undefined} radius={3} {...motion}
      shape={mode === "lollipop" ? (props: any) => {
        if (props.value == null || !Number.isFinite(Number(props.value))) return <g />;
        const color = colorByCategory ? categoryColor(props.payload.label) : (dimension.color || palette[0]);
        return <g><line x1={props.x} y1={props.y + props.height / 2} x2={props.x + props.width} y2={props.y + props.height / 2} stroke={color} strokeWidth={2} /><circle cx={props.x + props.width} cy={props.y + props.height / 2} r={5} fill={color} /></g>;
      } : undefined}
    />)}
  </BarChart> : diverging ? <BarChart data={records} layout="vertical" margin={{ top: 8, right: 28, bottom: 8, left: 8 }}>
    <CartesianGrid stroke="var(--mc-chart-grid, var(--mc-line))" horizontal={false} strokeDasharray="3 5" />
    <XAxis type="number" tickLine={false} axisLine={false} tick={{ fill: "var(--mc-muted)", fontSize: "var(--mc-type-chart)" }} />
    <YAxis type="category" dataKey="label" width={215} interval={0} tickLine={false} axisLine={false}
      tick={<CategoryTick language={language} maxLine={26} maxChars={28} fontSize={12} />} />
    <Tooltip {...viewportTooltip} filterNull={!tooltipFields?.length} content={<ChartTooltip fields={tooltipFields}
      color={(row) => Number(row?.[dimensions[0].key]) < 0 ? "var(--mc-chart-negative, var(--mc-chart-rose))" : "var(--mc-chart-positive, var(--mc-chart-teal))"} />} cursor={{ fill: "var(--mc-soft)" }} />
    <ReferenceLine x={0} stroke="var(--mc-muted)" />
    <Bar dataKey={dimensions[0].key} name={dimensions[0].label} maxBarSize={16} radius={3} {...motion}>
      {records.map((row, i) => <Cell key={i} fill={Number(row[dimensions[0].key]) < 0 ? "var(--mc-chart-negative, var(--mc-chart-rose))" : "var(--mc-chart-positive, var(--mc-chart-teal))"} />)}
    </Bar>
  </BarChart> : mode === "combo" ? <ComposedChart data={records} margin={{ top: 12, right: 34, left: 4, bottom: 0 }}>
    {axes}
    {dimensions.map((dimension, i) => i === 0
      ? <Bar key={dimension.key} dataKey={dimension.key} name={dimension.label} unit={dimension.unit} fill={palette[0]} fillOpacity={0.65} maxBarSize={32} radius={[4, 4, 0, 0]} {...motion} />
      : <Line key={dimension.key} dataKey={dimension.key} name={dimension.label} unit={dimension.unit} type="monotoneX" stroke={palette[i % palette.length]} strokeWidth={2.5} dot={{ r: 3, fill: "var(--mc-surface)", strokeWidth: 2 }} connectNulls={false} {...motion} />)}
  </ComposedChart> : mode === "area" ? <AreaChart data={records} margin={{ top: 12, right: 34, left: 4, bottom: 0 }}>
    <defs>{dimensions.map((dimension, i) => <linearGradient key={dimension.key} id={`${gradientId}-${i}`} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor={seriesColor(dimension, i)} stopOpacity="var(--mc-area-alpha-top, .24)" />
      <stop offset="100%" stopColor={seriesColor(dimension, i)} stopOpacity="var(--mc-area-alpha-bottom, .025)" />
    </linearGradient>)}</defs>
    {axes}
    {dimensions.map((dimension, i) => <Area key={dimension.key} type="monotoneX" dataKey={dimension.key} name={dimension.label} unit={dimension.unit} stroke={seriesColor(dimension, i)} fill={`url(#${gradientId}-${i})`} fillOpacity={1} strokeWidth={2.5} connectNulls={false} {...motion} />)}
  </AreaChart> : mode === "bar" || verticalStack && mode === "stacked" ? <BarChart data={chartRecords} barCategoryGap="24%" margin={{ top: 10, right: 24, left: 4, bottom: 0 }}>
    {axes}
    {dimensions.map((dimension, i) => <Bar key={dimension.key} dataKey={dimension.key} name={dimension.label} unit={normalizedStack ? "%" : dimension.unit} fill={dimension.color || palette[i % palette.length]} maxBarSize={44} stackId={mode === "stacked" ? "observed-counts" : undefined} radius={mode === "stacked" ? 0 : [6, 6, 0, 0]} {...motion}>
      {colorByCategory && records.map((row, index) => <Cell key={index} fill={categoryColor(row.label)} />)}
    </Bar>)}
  </BarChart> : <LineChart data={records} margin={{ top: 12, right: 34, left: 4, bottom: 0 }}>
    {axes}
    {dimensions.map((dimension, i) => <Line key={dimension.key} type="monotoneX" dataKey={dimension.key} name={dimension.label} stroke={seriesColor(dimension, i)} strokeDasharray={lineInks.current.get(dimension.label)?.dash} hide={hiddenSeries.includes(dimension.label)} strokeWidth={2.5} dot={records.length < 40 ? { r: 3, strokeWidth: 2, fill: "var(--mc-surface)" } : false} activeDot={{ r: 5 }} connectNulls={false} {...motion} />)}
  </LineChart>;
  return <div className="mc-chart-block"><figure className={`mc-plot${diverging ? " mc-plot-diverging" : ""}${horizontalSeries ? " mc-plot-horizontal-series" : ""}`} aria-label={title} style={horizontalSeries ? { height: Math.max(280, visible.length * (mode === "grouped" ? 50 : 42) + 76) } : diverging ? { height: Math.max(360, records.length * 38 + 56) } : undefined}>
    <figcaption className="mc-sr">{title}</figcaption>
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>{chart}</ResponsiveContainer>
  </figure>
    {timeCategory(chartCategory({ categoryKind, records })) && <ChartValues title={title} records={records} dimensions={dimensions} language={language} />}
  </div>;
}
