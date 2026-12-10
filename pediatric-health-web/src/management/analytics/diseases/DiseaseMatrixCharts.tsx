import { useId, useState } from "react";
import { ResponsiveContainer, Tooltip, Treemap, PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";
import { useWords } from "../../state/locale";
import { useChartMotion } from "../../theme/AdminTheme";
import { ChartTooltip, viewportTooltip, type TooltipPoint } from "../../interface/ChartTooltip";
import type { DiseaseAnalysis } from "./diseaseApi";
import type { Row } from "../../network/client";
import { diseasePartitions, heatmapYears, numberText, periodText, type DiseaseSeries, type Partition } from "./diseaseChartModel";

function DiseaseCaption({ series }: { series: DiseaseSeries }) {
  const { say, language } = useWords();
  return <figcaption className="mc-disease-facet-title"><div><b>{series.code}</b><span title={series.label}>{series.label}</span></div>
    <span>{numberText(series.total, language)} {say("lượt", "encounters")}</span></figcaption>;
}

export function DiseaseHeatmaps({ data, records, series }: { data: DiseaseAnalysis; records: Row[]; series: DiseaseSeries[] }) {
  const { say, language } = useWords();
  const max = Math.max(1, ...records.flatMap(row => series.map(s => Number(row[s.key] || 0))));
  return <div className="mc-disease-heatmaps"><div className="mc-heat-scale" aria-label={say("Thang màu số lượt", "Encounter color scale")}>
    <span>0</span><i aria-hidden="true" /><span>{numberText(max, language)} {say("lượt", "encounters")}</span>
    <span className="mc-heat-missing-key">{say("Gạch chéo: thiếu nguồn", "Hatched: unobserved")}</span>
  </div>{series.map(s => <Heatmap key={s.code} data={data} records={records} series={s} max={max} />)}</div>;
}
function Heatmap({ data, records, series, max }: { data: DiseaseAnalysis; records: Row[]; series: DiseaseSeries; max: number }) {
  const { say, language } = useWords();
  const [selected, select] = useState("");
  const years = heatmapYears(data, records, series.key), cells = years.flatMap(y => y.cells);
  const active = cells.find(c => c.period === selected);
  const valueText = (value: number | null) => value === null ? say("Chưa có dữ liệu nguồn", "Source not observed") : `${numberText(value, language)} ${say("lượt", "encounters")}`;
  return <figure className="mc-disease-facet" aria-label={`${say("Số lượt theo tháng", "Monthly encounters")} · ${series.code}`} data-chart-kind="heatmap">
    <DiseaseCaption series={series} />
    <div className="mc-heat-scroll" tabIndex={0} aria-label={say("Cuộn ngang để xem đủ 12 tháng", "Scroll to view all twelve months")}>
      <table className="mc-heat-table"><caption className="mc-sr">{series.code} · {series.label}</caption><thead><tr><th>{say("Năm / tháng", "Year / month")}</th>
        {Array.from({ length: 12 }, (_, i) => <th key={i} scope="col">{String(i + 1).padStart(2, "0")}</th>)}
      </tr></thead><tbody>{years.map(year => <tr key={year.year}><th scope="row">{year.year}<small>{year.months}/12 {say("tháng", "months")}</small></th>
        {year.cells.map(cell => {
          const level = cell.value == null ? "missing" : cell.value === 0 ? "zero" : String(Math.min(4, Math.floor(cell.value / max * 4) + 1));
          const label = `${series.code} · ${periodText(cell.period)} · ${valueText(cell.value)}`;
          return <td key={cell.period}><button type="button" data-period={cell.period} data-value={cell.value ?? "missing"} data-level={level}
            aria-label={label} title={label} onMouseEnter={() => select(cell.period)} onFocus={() => select(cell.period)} onClick={() => select(cell.period)}>
            {cell.value == null ? "—" : numberText(cell.value, language)}</button></td>;
        })}</tr>)}</tbody></table>
    </div>
    {active && <p className="mc-heat-detail" role="status"><b>{periodText(active.period)}</b> · {valueText(active.value)}</p>}
  </figure>;
}

export function PartitionTooltip({ item, total, code }: { item: Partition; total: number; code: string }) {
  const { say, language } = useWords();
  return <div className="mc-disease-tooltip"><strong>{item.label}</strong><span className="mc-disease-tooltip-unit">{code}</span>
    <div className="mc-partition-tooltip-count"><b>{numberText(item.value, language)}</b> {say("lượt", "encounters")}<span>{total ? numberText(item.value / total * 100, language) + "%" : "—"} · {say("trong", "of")} {numberText(total, language)}</span></div>
    {item.names.length > 1 && <small>{say("Tên đã lưu", "Recorded names")}: {item.names.join("; ")}</small>}
  </div>;
}
function PartitionHover({ active, payload, total, code, coordinate }: {
  active?: boolean; payload?: { payload?: Partition }[]; total: number; code: string; coordinate?: TooltipPoint;
}) {
  const { say, language } = useWords();
  const item = payload?.[0]?.payload;
  if (!active || !item?.label) return null;
  return <ChartTooltip coordinate={coordinate} title={item.label} unit={code}
    rows={[
      { label: say("Số lượt", "Encounters"), value: numberText(item.value, language), color: item.color },
      { label: say("Tỷ trọng", "Share"), value: total ? numberText(item.value / total * 100, language) + "%" : "—" },
    ]}
    total={numberText(total, language)}
    metadata={item.names?.length > 1 ? [{ label: say("Tên đã lưu", "Recorded names"), value: item.names.join("; ") }] : undefined} />;
}

type TileProps = { x?: number; y?: number; width?: number; height?: number; depth?: number; id?: string; label?: string; value?: number; color?: string; select: (id: string) => void };
function ProvinceTile({ x = 0, y = 0, width = 0, height = 0, depth = 0, id = "", label = "", value = 0, color, select }: TileProps) {
  const { language, say } = useWords();
  if (depth !== 1) return null;
  const text = `${label} · ${numberText(value, language)} ${say("lượt", "encounters")}`;
  const short = label.length > Math.floor(width / 7) ? label.slice(0, Math.max(0, Math.floor(width / 7) - 1)) + "…" : label;
  return <g className="mc-province-tile" tabIndex={0} role="button" aria-label={text} onFocus={() => select(id)} onMouseEnter={() => select(id)}
    onClick={() => select(id)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(id); } }}>
    <title>{text}</title><rect x={x + 2} y={y + 2} width={Math.max(0, width - 4)} height={Math.max(0, height - 4)} rx={5} fill={`color-mix(in srgb,${color} 28%,var(--mc-surface))`} stroke={color} strokeOpacity={0.35} />
    {width > 65 && height > 43 && <text x={x + 12} y={y + 23} fill="var(--mc-ink)" fontSize={12} fontFamily="inherit"><tspan>{short}</tspan><tspan x={x + 12} dy={19} fontWeight={600}>{numberText(value, language)}</tspan></text>}
  </g>;
}

export function DiseasePartitions({ data, series, genderMode = "share", areaBars = false }: {
  data: DiseaseAnalysis; series: DiseaseSeries[]; genderMode?: "donut" | "share" | "columns" | "stacked"; areaBars?: boolean;
}) {
  const { say } = useWords();
  if (data.view === "gender" && genderMode !== "donut") return <GenderComparison data={data} series={series} mode={genderMode} />;
  return <div className={data.view === "gender" ? "mc-disease-waffles" : "mc-disease-treemaps"}>{series.map(s =>
    <PartitionChart key={s.code} data={data} series={s} unknown={say("Chưa xác định", "Unspecified")} areaBars={areaBars} />)}</div>;
}
function PartitionChart({ data, series, unknown, areaBars }: { data: DiseaseAnalysis; series: DiseaseSeries; unknown: string; areaBars: boolean }) {
  const { say, language } = useWords();
  const [selected, select] = useState<string | null>(null);
  const items = diseasePartitions(data, series.code, unknown), sum = items.reduce((n, item) => n + item.value, 0);
  const active = items.find(item => item.id === selected), gender = data.view === "gender";
  const motion = useChartMotion(items.length);
  const max = areaBars ? Math.max(1, ...items.map(item => item.value)) : 1;
  const detail = <div className="mc-partition-detail" aria-live="polite">{active && <PartitionTooltip item={active} code={series.code} total={sum} />}</div>;
  const bars = areaBars && <><ol className="mc-province-list mc-province-bars" aria-label={say("Xếp hạng địa phương", "Province ranking")}>
    {items.map(item => <li key={item.id}><button type="button" aria-pressed={selected === item.id}
      onFocus={() => select(item.id)} onMouseEnter={() => select(item.id)} onClick={() => select(item.id)}>
      <span>{item.label}</span><b>{numberText(item.value, language)}</b>
      <span className="mc-province-bar-track" aria-hidden="true"><span style={{ width: (item.value / max * 100) + "%", background: item.color }} /></span>
    </button></li>)}
  </ol>{detail}</>;
  return <figure className="mc-disease-facet" aria-label={`${gender ? say("Số lượt theo giới tính", "Encounters by gender") : say("Số lượt theo địa phương", "Encounters by province")} · ${series.code}`} data-chart-kind={gender ? "donut" : areaBars ? "province-bars" : "treemap"}>
    <DiseaseCaption series={series} />
    {sum !== series.total ? <p role="alert">{say("Tổng phân loại chưa khớp tổng của mã ICD. Hãy tải lại số liệu; biểu đồ tỷ trọng tạm không hiển thị.", "Category counts do not match the ICD total. Reload statistics; composition is withheld.")}</p> : !sum ?
      <p className="mc-empty">{say("Không có lượt trong bộ lọc này.", "No encounters in this scope.")}</p> : areaBars ? bars : <>
      <div className={`mc-partition-layout ${gender ? "mc-partition-gender" : "mc-partition-area"}`}>
      <div className={gender ? "mc-donut-canvas" : "mc-treemap-canvas"}>
        {gender ? <><ResponsiveContainer width="100%" height="100%" minWidth={0}><PieChart><Pie data={items} nameKey="label" dataKey="value" innerRadius="63%" outerRadius="86%" stroke="var(--mc-surface)" strokeWidth={2}
          onMouseEnter={item => select(item.id)} onClick={item => select(item.id)} {...motion}>{items.map(item => <Cell key={item.id} fill={item.color} />)}</Pie>
          <Tooltip {...viewportTooltip} content={<PartitionHover code={series.code} total={sum} />} /></PieChart></ResponsiveContainer><span className="mc-donut-center"><b>{numberText(sum, language)}</b><small>{say("lượt", "encounters")}</small></span></> : <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <Treemap data={items} dataKey="value" nameKey="label" content={<ProvinceTile select={select} />} {...motion} isUpdateAnimationActive={false}>
              <Tooltip {...viewportTooltip} content={<PartitionHover code={series.code} total={sum} />} />
            </Treemap>
        </ResponsiveContainer>}
      </div>
      <div className="mc-partition-reading">
      {gender ? <><div className="mc-partition-reading-heading"><span>{say("Giới tính", "Gender")}</span><span>{say("Số lượt / tỷ trọng", "Encounters / share")}</span></div>
        <ul className="mc-gender-legend" aria-label={`${say("Tỷ trọng giới tính", "Gender composition")} · ${series.code}`}>
        {items.map(item => <li key={item.id}><button type="button" aria-pressed={selected === item.id} onClick={() => select(item.id)} onFocus={() => select(item.id)}>
          <i style={{ background: item.color }} aria-hidden="true" /><span>{item.label}</span><b>{numberText(item.value, language)}</b><small>{numberText(item.value / sum * 100, language)}%</small>
        </button></li>)}
      </ul></> : <><h3>{say("Địa phương", "Provinces")}</h3><p className="mc-disease-chart-hint">{say(`${items.length} tỉnh / phân loại · đủ ${numberText(sum, language)} lượt`, `${items.length} provinces / categories · all ${numberText(sum, language)} encounters`)}</p>
        <ol className="mc-province-list">{items.map(item => <li key={item.id}><button type="button" aria-pressed={selected === item.id} onClick={() => select(item.id)}><i style={{ background: item.color }} /><span>{item.label}</span><b>{numberText(item.value, language)}</b></button></li>)}</ol></>}
      {detail}
      </div></div>
    </>}
  </figure>;
}

export function genderColumns(data: DiseaseAnalysis, unknown: string) {
  const categories = [...new Set(data.rows.map(row => row.category || unknown))];
  const rows = data.diseases.map(disease => {
    const parts = diseasePartitions(data, disease.icd_code, unknown);
    return { label: disease.icd_code, total: disease.encounters,
      ...Object.fromEntries(categories.flatMap((category, index) => {
        const value = parts.find(item => item.label === category)?.value || 0;
        return [[`raw${index}`, value], [`p${index}`, disease.encounters ? value / disease.encounters * 100 : 0]];
      })) };
  });
  return { categories, rows, valid: rows.every(row => categories.reduce((sum, _, i) => sum + Number((row as Row)[`raw${i}`]), 0) === row.total) };
}
function GenderComparison({ data, series, mode }: { data: DiseaseAnalysis; series: DiseaseSeries[]; mode: "share" | "columns" | "stacked" }) {
  const { say, language } = useWords(), uid = useId().replace(/:/g, "");
  const { categories, rows, valid } = genderColumns(data, say("Chưa xác định", "Unspecified"));
  const motion = useChartMotion(rows.length * categories.length);
  if (!valid) return <p role="alert">{say("Tổng phân loại chưa khớp. Hãy tải lại.", "Category totals do not match. Reload.")}</p>;
  const share = mode === "share";
  return <figure className="mc-gender-comparison" aria-label={say("Số lượt theo giới tính", "Encounters by gender")} data-chart-kind={share ? "gender-100" : `gender-${mode}`}>
    <p className="mc-disease-chart-hint">{share ? say("Tỷ trọng tính trên tổng lượt của từng mã ICD.", "Shares use the total encounters of each ICD code.") : say("Đơn vị: lượt ghi nhận.", "Unit: recorded encounters.")}</p>
    <div className="mc-gender-patterns">{categories.map((category, i) => <span key={category}><i style={{ background: i === 0 ? "var(--mc-accent)" : `repeating-linear-gradient(${i * 45}deg,var(--mc-accent) 0 2px,var(--mc-surface) 2px 5px)` }} />{category}</span>)}</div>
    <div className="mc-disease-cartesian-scroll"><div style={{ minWidth: Math.max(400,series.length*120), height: 320 }}>
    <ResponsiveContainer width="100%" height="100%" minWidth={0}><BarChart data={rows} accessibilityLayer margin={{ top: 12, right: 20, left: 0, bottom: 8 }}>
      <defs>{categories.map((_, i) => series.map(s => <pattern key={`${s.key}-${i}`} id={`${uid}-${s.key}-${i}`} patternUnits="userSpaceOnUse" width={6 + i * 2} height={6 + i * 2} patternTransform={`rotate(${i * 45})`}>
        <rect width="100%" height="100%" fill={s.color} opacity={1 - Math.min(i,3)*.14} />
        {i > 0 && <line x1={0} y1={0} x2={0} y2={10} stroke="var(--mc-surface)" strokeWidth={2} />}
      </pattern>))}</defs>
      <CartesianGrid vertical={false} stroke="var(--mc-chart-grid)" strokeDasharray="3 5" />
      <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: "var(--mc-ink)" }} />
      <YAxis domain={share ? [0,100] : undefined} allowDecimals={share} tickFormatter={v => share ? v+"%" : numberText(Number(v), language)} axisLine={false} tickLine={false} width={55} tick={{ fontSize: 12, fill: "var(--mc-muted)" }} />
      <Tooltip {...viewportTooltip} content={({ active, payload, label, coordinate }) => {
        if (!active || !payload?.length) return null;
        const row = payload[0].payload;
        const ink = series.find(item => item.code === row.label)?.color ?? "var(--mc-accent)";
        return <ChartTooltip coordinate={coordinate} title={label} unit={say("lượt", "encounters")} total={numberText(row.total, language)}
          rows={categories.map((category, i) => ({
            label: category,
            color: i === 0 ? ink : `repeating-linear-gradient(${i * 45}deg, ${ink} 0 2px, var(--mc-surface) 2px 5px)`,
            value: `${numberText(Number(row[`raw${i}`]), language)} · ${numberText(Number(row[`p${i}`]), language)}%`,
          }))} />;
      }} />
      {categories.map((category, i) => <Bar key={category} dataKey={`${share ? "p" : "raw"}${i}`} stackId={mode === "columns" ? undefined : "gender"} name={category} maxBarSize={80} {...motion}>
        {series.map(s => <Cell key={s.code} fill={`url(#${uid}-${s.key}-${i})`} />)}
      </Bar>)}
    </BarChart></ResponsiveContainer></div></div>
    <ul className="mc-gender-code-legend">{series.map(s => <li key={s.code}><i style={{ background:s.color }} /><b>{s.code}</b><span title={s.label}>{s.label}</span></li>)}</ul>
    <table className="mc-sr" aria-label={say("Giới tính: số lượt và tỷ trọng", "Gender counts and shares")}><thead><tr><th>ICD</th>{categories.map(c => <th key={c}>{c}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.label}><th>{row.label}</th>{categories.map((c,i) => <td key={c}>{String((row as Row)[`raw${i}`])} · {numberText(Number((row as Row)[`p${i}`]),language)}%</td>)}</tr>)}</tbody></table>
  </figure>;
}
