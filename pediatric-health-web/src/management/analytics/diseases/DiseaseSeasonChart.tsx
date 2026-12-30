import { useState } from "react";
import { ResponsiveContainer } from "recharts";
import { useWords } from "../../state/locale";
import type { DiseaseAnalysis } from "./diseaseApi";
import { numberText, seasonalPairs, type DiseaseSeries, type SeasonPoint, type SeasonPair } from "./diseaseChartModel";

const seasonInk = { dry: "#087f78", wet: "#6467b9", other: "#657787" };

export function DiseaseSeasonChart({ data, series }: { data: DiseaseAnalysis; series: DiseaseSeries[] }) {
  const { say } = useWords();
  const max = Math.max(1, ...series.flatMap(s => seasonalPairs(data, s.code, "").flatMap(row => row.points.map(p => p.value))));
  const magnitude = 10 ** Math.floor(Math.log10(max)), domain = Math.ceil(max / magnitude) * magnitude;
  return <div className="mc-season-charts"><div className="mc-season-legend">
    <span><i style={{ background: seasonInk.dry }} />{say("Mùa khô", "Dry season")}</span>
    <span><i style={{ background: seasonInk.wet }} />{say("Mùa mưa", "Rainy season")}</span>
    <span><i style={{ background: seasonInk.other }} />{say("Chưa phân loại", "Unclassified")}</span>
  </div><div className="mc-season-facets">{series.map(s => <SeasonFacet key={s.code} data={data} series={s} domain={domain} />)}</div></div>;
}

function SeasonFacet({ data, series, domain }: { data: DiseaseAnalysis; series: DiseaseSeries; domain: number }) {
  const { say, language } = useWords();
  const [selected, select] = useState("");
  const rows = seasonalPairs(data, series.code, say("Chưa xác định", "Unspecified"));
  const points = rows.flatMap((row, i) => row.points.map((point, j) => ({ id: `${i}:${j}`, row: row.label, point })));
  const active = points.find(p => p.id === selected);
  const height = Math.max(140, rows.length * 44 + 72);
  const total = rows.reduce((sum, row) => sum + row.points.reduce((n, point) => n + point.value, 0), 0);
  return <figure className="mc-disease-facet mc-season-facet" aria-label={`${say("Số lượt theo mùa và năm", "Encounters by season and year")} · ${series.code}`} data-chart-kind="paired-lollipop">
    <figcaption className="mc-disease-facet-title"><div><b>{series.code}</b><span title={series.label}>{series.label}</span></div><span>{numberText(series.total, language)} {say("lượt", "encounters")}</span></figcaption>
    {total !== series.total ? <p role="alert">{say("Tổng chưa khớp. Hãy tải lại.", "Totals do not match. Reload.")}</p> : <>
    <div className="mc-season-scroll" tabIndex={0} aria-label={say("Biểu đồ so mùa", "Season comparison chart")}>
      <div style={{ minWidth: 460, height }}><ResponsiveContainer width="100%" height="100%" minWidth={0}><SeasonDrawing rows={rows} series={series} domain={domain} select={select} /></ResponsiveContainer></div>
    </div>
    {active && <div className="mc-season-detail mc-disease-tooltip" role="status"><strong>{active.row} · {active.point.season}</strong><span>{series.code} · <b>{numberText(active.point.value, language)}</b> {say("lượt", "encounters")}</span></div>}
    </>}
  </figure>;
}

function SeasonDrawing({ rows, series, domain, select, width: measuredWidth = 620, height = 200 }: {
  rows: SeasonPair[]; series: DiseaseSeries; domain: number; select: (id: string) => void; width?: number; height?: number;
}) {
  const { say, language } = useWords();
  const width = Math.max(460, measuredWidth), left = 145, right = 26, top = 32, rowHeight = 44;
  const x = (value: number) => left + value / domain * (width - left - right);
  const ticks = [...new Set(Array.from({ length: 5 }, (_, i) => Math.floor(domain * i / 4)))];
  const label = (row: string, point: SeasonPoint) => `${series.code} · ${row} · ${point.season} · ${numberText(point.value, language)} ${say("lượt", "encounters")}`;
  return (
      <svg className="mc-season-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={series.code}>
        {ticks.map(tick => <g key={tick}><line x1={x(tick)} x2={x(tick)} y1={top - 14} y2={height - 34} stroke="var(--mc-chart-grid)" strokeDasharray="3 5" />
          <text x={x(tick)} y={height - 12} textAnchor="middle" fill="var(--mc-muted)" fontSize={12}>{numberText(tick, language)}</text></g>)}
        {rows.map((row, index) => {
          const y = top + index * rowHeight, dry = row.points.find(p => p.kind === "dry"), wet = row.points.find(p => p.kind === "wet");
          return <g key={row.label}><text x={left - 12} y={y + 4} textAnchor="end" fill="var(--mc-muted)" fontSize={12}><title>{row.label}</title>{row.label.length > 21 ? row.label.slice(0, 20) + "…" : row.label}</text>
            <line x1={left} x2={width - right} y1={y} y2={y} stroke="var(--mc-line)" strokeOpacity={0.4} />
            {dry && wet && <line className="mc-season-connector" x1={x(dry.value)} x2={x(wet.value)} y1={y} y2={y} stroke="#8fabc0" strokeWidth={4} strokeLinecap="round" />}
            {row.points.map((point, j) => {
              const text = label(row.label, point), id = `${index}:${j}`;
              const offset = dry && wet && dry.value === wet.value ? point.kind === "dry" ? -5 : 5 : 0;
              return <g key={point.season} className="mc-season-point" data-value={point.value} data-season={point.season} role="button" tabIndex={0} aria-label={text}
                onMouseEnter={() => select(id)} onFocus={() => select(id)} onClick={() => select(id)}
                onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(id); } }}>
                <title>{text}</title><circle cx={x(point.value)} cy={y + offset} r={10} fill="transparent" />
                <circle className="mc-season-dot" cx={x(point.value)} cy={y + offset} r={5.5} fill={seasonInk[point.kind]} stroke="var(--mc-surface)" strokeWidth={2} />
              </g>;
            })}
            {row.pair && (!dry || !wet) && <text x={width - right} y={y - 12} textAnchor="end" fontSize={10} fill="var(--mc-muted)">{say("Thiếu một mùa", "One season missing")}</text>}
          </g>;
        })}
      </svg>
  );
}
