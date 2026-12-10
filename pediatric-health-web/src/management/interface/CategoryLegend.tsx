import { useState } from "react";
import type { Row } from "../network/client";
import { useWords } from "../state/locale";
import { Pager } from "./RecordGrid";

export function CategoryLegend({ records, valueKey, label, formatLabel, color, unit = "" }: {
  records: Row[]; valueKey: string; label: string; formatLabel: (value: unknown) => string; color: (value: unknown, index: number) => string; unit?: string;
}) {
  const { language } = useWords();
  const [offset, setOffset] = useState(0);
  const pageSize = 10 + Number(records.some(row => row.other === true));
  const start = Math.min(offset, Math.max(0, Math.floor((records.length - 1) / pageSize) * pageSize));
  const visible = records.slice(start, start + pageSize);
  return <div className="mc-category-legend">
    <ul className="mc-chart-key" aria-label={label}>
      {visible.map((row, index) => <li key={index}>
        <i aria-hidden="true" style={{ background: color(row.label, start + index) }} /><span title={String(row.label)}>{formatLabel(row.label)}</span>
        <b>{row[valueKey] == null ? "—" : `${Number(row[valueKey]).toLocaleString(language === "vi" ? "vi-VN" : "en", { maximumFractionDigits: 3 })}${unit}`}</b>
      </li>)}
    </ul>
    {records.length > pageSize && <Pager start={start} count={visible.length} total={records.length} size={pageSize} change={setOffset} />}
  </div>;
}
