import { useState } from "react";
import { useWords } from "../../state/locale";
import type { DiseaseAnalysis } from "./diseaseApi";
import { diseasePartitions, numberText, type DiseaseSeries, type Partition } from "./diseaseChartModel";
import { PartitionTooltip } from "./DiseaseMatrixCharts";
import "../../interface/bubble-charts.css";

/** Union of stored province identifiers. No geographic or ICD normalization. */
export function provinceMatrix(data: DiseaseAnalysis, series: DiseaseSeries[], unknown: string) {
  const columns = series.map(s => ({ ...s, items: diseasePartitions(data, s.code, unknown) }));
  const provinces = new Map<string, { id: string; label: string; names: string[]; total: number }>();
  for (const column of columns) for (const item of column.items) {
    const row = provinces.get(item.id) || { id: item.id, label: item.label, names: [], total: 0 };
    row.total += item.value;
    row.names = [...new Set([...row.names, ...item.names])];
    provinces.set(item.id, row);
  }
  const codes = new Set(series.map(s => s.code));
  const valid = codes.size === series.length && data.rows.every(row => codes.has(row.icd_code) && Number.isFinite(row.encounters) && row.encounters >= 0) &&
    columns.every(c => Number.isFinite(c.total) && c.total >= 0 && c.items.reduce((n, item) => n + item.value, 0) === c.total);
  return { columns, provinces: [...provinces.values()].sort((a, b) => b.total - a.total || a.id.localeCompare(b.id)),
    max: Math.max(0, ...columns.flatMap(c => c.items.map(item => item.value))), valid };
}

export function DiseaseProvinceMatrix({ data, series }: { data: DiseaseAnalysis; series: DiseaseSeries[] }) {
  const { say, language } = useWords(), [selected, select] = useState<{ code: string; id: string } | null>(null);
  const { columns, provinces, max, valid } = provinceMatrix(data, series, say("Chưa xác định", "Unspecified"));
  const activeColumn = columns.find(c => c.code === selected?.code), active = activeColumn?.items.find(item => item.id === selected?.id);
  const scope = say("Bộ lọc hiện tại · tỷ trọng trong từng mã ICD", "Current filters · shares within each ICD");
  const describe = (column: DiseaseSeries, item?: Partition) => `${column.code} · ${column.label} · ${item?.label || ""} · ${item ? numberText(item.value, language) + " " + say("lượt", "encounters") : say("Không có dòng ghi nhận", "No recorded row")} · ${item && column.total ? numberText(item.value / column.total * 100, language) + "%" : "—"} · ${scope}`;
  if (!valid) return <p role="alert">{say("Tổng phân loại chưa khớp tổng của mã ICD. Hãy tải lại số liệu; biểu đồ tỷ trọng tạm không hiển thị.", "Category counts do not match the ICD total. Reload statistics; composition is withheld.")}</p>;
  return <figure className="mc-province-matrix" aria-label={say("Ma trận mã ICD và địa phương", "ICD by province matrix")} data-chart-kind="bubble-matrix">
    <div className="mc-province-matrix-scroll" tabIndex={0} aria-label={say("Cuộn để xem đầy đủ địa phương và mã ICD", "Scroll for all provinces and ICD codes")}>
      <table style={{ minWidth: 210 + series.length * 150 }}><caption className="mc-sr">{scope}</caption><thead><tr><th scope="col">{say("Địa phương", "Province")}<small>{provinces.length} {say("tỉnh / phân loại", "provinces / categories")}</small></th>
        {columns.map(column => <th key={column.code} scope="col"><strong><i style={{ background: column.color }} aria-hidden="true" />{column.code}</strong><small title={column.label}>{column.label}</small><small>{numberText(column.total, language)} {say("lượt", "encounters")}</small></th>)}
      </tr></thead><tbody>{provinces.map(province => <tr key={province.id}><th scope="row" title={province.names.join("; ")}>{province.label}</th>
        {columns.map(column => { const item = column.items.find(part => part.id === province.id), label = describe(column, item);
          return <td key={column.code}>{item ? <button type="button" aria-label={label} title={label} aria-pressed={selected?.code === column.code && selected.id === province.id}
            onFocus={() => select({ code: column.code, id: province.id })} onMouseEnter={() => select({ code: column.code, id: province.id })} onClick={() => select({ code: column.code, id: province.id })}>
            <svg width={42} height={42} viewBox="0 0 42 42" aria-hidden="true"><circle cx={21} cy={21} r={max ? 18 * Math.sqrt(item.value / max) : 0} fill={column.color} fillOpacity={0.75} /></svg>
            <span>{numberText(item.value, language)}</span>
          </button> : <span title={say("Không có dòng ghi nhận cho tổ hợp này; không thay bằng 0", "No recorded row for this combination; not substituted with zero")} aria-label={`${column.code} · ${province.label} · ${say("Không có dòng ghi nhận", "No recorded row")}`}>—</span>}</td>;
        })}</tr>)}</tbody></table>
    </div>
    <figcaption className="mc-bubble-caption">{say("Diện tích = số lượt · cùng thang đo cho mọi mã · — không có dòng ghi nhận", "Area = encounters · shared scale across codes · — no recorded row")}</figcaption>
    <div className="mc-partition-detail" aria-live="polite">{active && activeColumn ? <PartitionTooltip item={active} total={activeColumn.total} code={`${activeColumn.code} · ${activeColumn.label} · ${scope}`} /> : <p className="mc-muted">{say("Chọn một ô để xem số lượt và tỷ trọng trong mã ICD.", "Select a cell for encounters and its share within the ICD.")}</p>}</div>
  </figure>;
}
