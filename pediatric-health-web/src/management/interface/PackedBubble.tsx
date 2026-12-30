import { useMemo, useState } from "react";
import type { Row } from "../network/client";
import { useWords } from "../state/locale";
import { packCircles } from "./circlePacking";
import "./bubble-charts.css";

export function PackedBubble({ records, field, title, scope, color, displayLabel, showLegend = true }: {
  records: Row[]; field: string; title: string; scope?: string; color: (label: string) => string;
  displayLabel: (label: string) => string; showLegend?: boolean;
}) {
  const { say, language } = useWords(), [selected, select] = useState<string | null>(null);
  const items = records.map((row, i) => ({ id: String(i), label: String(row.label ?? ""), value: row[field] == null ? null : Number(row[field]) }));
  const circles = useMemo(() => packCircles(records.map((row, i) => ({ id: String(i), value: Number(row[field]) }))), [records, field]);
  const invalid = items.some(item => item.value !== null && (!Number.isFinite(item.value) || item.value < 0));
  const complete = items.every(item => item.value !== null), total = items.reduce((sum, item) => sum + (item.value || 0), 0);
  const number = (n: number) => n.toLocaleString(language === "vi" ? "vi-VN" : "en", { maximumFractionDigits: 1 });
  const value = (item: typeof items[number]) => item.value === null ? say("Chưa có dữ liệu", "Not observed") : `${number(item.value)} ${say("lượt", "encounters")}`;
  const share = (item: typeof items[number]) => complete && total > 0 && item.value !== null ? `${number(item.value / total * 100)}%` : "—";
  const scopeText = scope || say("Các nhóm đang hiển thị", "Displayed groups");
  const active = items.find(item => item.id === selected);
  if (invalid) return <p role="alert">{say("Số lượt chưa hợp lệ. Hãy tải lại số liệu.", "Invalid encounter counts. Reload statistics.")}</p>;
  const describe = (item: typeof items[number]) => `${item.label} · ${value(item)} · ${share(item)} · ${scopeText}`;
  return <figure className="mc-packed-bubble" aria-label={title} data-chart-kind="packed-bubble">
    <div className="mc-bubble-layout"><div className="mc-bubble-stage">
      {circles.length ? <svg role="img" viewBox="0 0 600 440" aria-label={say("Diện tích vòng tròn tỷ lệ với số lượt", "Circle area is proportional to encounters")}>
        {circles.map(circle => { const item = items[Number(circle.id)], ink = color(item.label), label = displayLabel(item.label);
          const max = Math.floor(circle.r / 4), caption = label.length > max ? label.slice(0, Math.max(0, max - 1)) + "…" : label;
          return <g key={circle.id} className="mc-packed-node" data-active={selected === circle.id} tabIndex={0} role="button" aria-label={describe(item)}
            onMouseEnter={() => select(circle.id)} onFocus={() => select(circle.id)} onClick={() => select(circle.id)}
            onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(circle.id); } }}>
            <title>{describe(item)}</title><circle cx={circle.x} cy={circle.y} r={circle.r} fill={`color-mix(in srgb, ${ink} 23%, var(--mc-surface))`} stroke={ink} strokeWidth={1.3} />
            {circle.r >= 32 && <text x={circle.x} y={circle.y - 3} textAnchor="middle" aria-hidden="true"><tspan>{caption}</tspan><tspan x={circle.x} dy={21} fontWeight={600}>{number(circle.value)}</tspan></text>}
          </g>;
        })}
      </svg> : <p className="mc-empty">{say("Chưa có giá trị dương để biểu diễn diện tích.", "No positive observations to display as areas.")}</p>}
      <div className="mc-bubble-detail" aria-live="polite">{active ? <><strong>{active.label}</strong><span>{value(active)} <b>{share(active)}</b></span><small>{scopeText} · {say("Tổng các nhóm hiển thị", "Displayed group total")}: {complete ? number(total) : say("Chưa đủ dữ liệu", "Incomplete")}</small></> : <span>{say("Chọn vòng tròn hoặc tên nhóm để xem chi tiết", "Select a circle or group for details")}</span>}</div>
    </div>
    {showLegend && <ol className="mc-bubble-legend" aria-label={say("Chú giải nhóm bệnh", "Disease group legend")}>{items.map(item => <li key={item.id}>
      <button type="button" aria-pressed={selected === item.id} aria-label={describe(item)} onFocus={() => select(item.id)} onMouseEnter={() => select(item.id)} onClick={() => select(item.id)}>
        <i style={{ background: color(item.label) }} aria-hidden="true" /><span title={item.label}>{displayLabel(item.label)}</span><b>{item.value === null ? "—" : number(item.value)}</b>
      </button></li>)}</ol>}
    </div><figcaption className="mc-bubble-caption">{scopeText} · {say("Diện tích = số lượt; tỷ trọng trong các nhóm hiển thị", "Area = encounters; shares of displayed groups")}</figcaption>
    <table className="mc-sr" aria-label={`${title} · ${say("Số liệu", "Values")}`}><thead><tr><th>{say("Nhóm", "Group")}</th><th>{say("Lượt", "Encounters")}</th></tr></thead><tbody>{items.map(item => <tr key={item.id}><td>{displayLabel(item.label)}</td><td>{item.value === null ? "—" : number(item.value)}</td></tr>)}</tbody></table>
  </figure>;
}
