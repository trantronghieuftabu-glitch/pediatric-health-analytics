import { useEffect, useId, useState } from "react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Brush } from "recharts";
import type { PlotProps } from "./chartTypes";
import type { Row } from "../network/client";
import { normalized } from "../network/client";
import { useWords } from "../state/locale";
import { useSavedState, stateRules as rules } from "../state/screenState";
import { useChartMotion } from "../theme/AdminTheme";
import { Pager } from "./RecordGrid";
import { Empty, Field } from "./Elements";
import { ChartTooltip, viewportTooltip } from "./ChartTooltip";
import "./analysis-charts.css";

/** A common calendar and a common zero-based scale; absent observations stay null. */
export function smallMultipleData(records: Row[], dimensions: PlotProps["dimensions"]) {
  const observed = records.filter((row) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(row.label)));
  const byPeriod = new Map(observed.map((row) => [String(row.label), row]));
  const periods = [...byPeriod.keys()].sort();
  const rows: Row[] = [];
  const ordinal = (period: string) => Number(period.slice(0, 4)) * 12 + Number(period.slice(5)) - 1;
  if (periods.length) for (let month = ordinal(periods[0]); month <= ordinal(periods.at(-1)!); month++) {
    const label = `${Math.floor(month / 12)}-${String(month % 12 + 1).padStart(2, "0")}`;
    rows.push(Object.fromEntries([["label", label], ...dimensions.map((dimension) => [dimension.key, byPeriod.get(label)?.[dimension.key] ?? null])]));
  }
  const values = rows.flatMap((row) => dimensions.map((item) => row[item.key])).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  return { rows, domain: [0, Math.max(1, ...values)] as [number, number] };
}

export function SeriesTooltip({ active, payload, label, coordinate }: any) {
  const { say, language } = useWords();
  if (!active || !payload?.length) return null;
  const { value, name, color } = payload[0];
  return <ChartTooltip coordinate={coordinate} localOnly title={String(label)} unit={say("lượt", "encounters")}
    rows={[{ label: name, color, value: value == null ? say("Thiếu dữ liệu", "Not observed") : Number(value).toLocaleString(language === "vi" ? "vi-VN" : "en") }]} />;
}

export function SmallMultiples({ records, dimensions, title, stateKey, inks, animate = true, interactiveRange = false }: {
  records: Row[]; dimensions: PlotProps["dimensions"]; title: string; stateKey?: string; inks?: PlotProps["seriesInks"]; animate?: boolean; interactiveRange?: boolean;
}) {
  const { say, language } = useWords();
  const syncId = useId();
  const [search, setSearch] = useSavedState(`small:${stateKey || title}:search`, "", rules.text(200)),
    [offset, setOffset] = useSavedState(`small:${stateKey || title}:offset`, 0, rules.integer(0,1000000));
  const [range, setRange] = useState<{ start?: number; end?: number }>({});
  useEffect(() => setRange({}), [records]);
  const { rows, domain } = smallMultipleData(records, dimensions);
  const matching = dimensions.filter((item) => normalized(item.label).includes(normalized(search)));
  const start = Math.min(offset, Math.max(0, Math.floor((matching.length - 1) / 6) * 6));
  const page = matching.slice(start, start + 6);
  const visible = rows.slice(range.start ?? 0, range.end == null ? undefined : range.end + 1);
  const configured = useChartMotion(rows.length * page.length);
  const motion = { ...configured, isAnimationActive: configured.isAnimationActive && animate };
  return <div className="mc-small-multiples" aria-label={title}>
    <div className="mc-multiple-toolbar">
      <p className="mc-muted">{say("Cùng trục thời gian và thang Y · lượt bệnh viện", "Shared time and Y scales · hospital encounters")}</p>
      {!interactiveRange && dimensions.length > 6 && <Field label={say("Tìm trong nhóm đã chọn", "Find a selected group")}><input value={search} onChange={(event) => { setSearch(event.target.value); setOffset(0); }} /></Field>}
    </div>
    {!page.length || !rows.length ? <Empty /> : <div className="mc-small-grid">
      {page.map((dimension) => <article className="mc-small-panel" key={dimension.key}>
        <h3 title={dimension.label}>{dimension.label}</h3>
        <figure aria-label={dimension.label} data-y-domain={domain.join(",")}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <LineChart data={visible} syncId={syncId} syncMethod="value" margin={{ top: 12, right: 16, bottom: 8, left: 0 }}>
              <CartesianGrid stroke="var(--mc-chart-grid)" vertical={false} strokeDasharray="3 5" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={36} tick={{ fill: "var(--mc-muted)", fontSize: 12 }} />
              <YAxis domain={domain} allowDataOverflow tickCount={4} width={60} tickLine={false} axisLine={false} tickFormatter={(value) => Number(value).toLocaleString(language === "vi" ? "vi-VN" : "en")}
                tick={{ fill: "var(--mc-muted)", fontSize: 12 }} />
              <Tooltip {...viewportTooltip} filterNull={false} content={<SeriesTooltip />} />
              <Line dataKey={dimension.key} name={dimension.label} type="linear" connectNulls={false} stroke={dimension.color || inks?.get(dimension.label)?.color || "var(--mc-chart-series-1)"}
                strokeDasharray={inks?.get(dimension.label)?.dash} strokeWidth={2} dot={visible.length < 24 ? { r: 2.5 } : false} activeDot={{ r: 4 }} {...motion} />
            </LineChart>
          </ResponsiveContainer>
        </figure>
      </article>)}
    </div>}
    {matching.length > 6 && <Pager label={say("Phân trang biểu đồ riêng", "Small multiple pagination")} start={start} count={page.length} total={matching.length} size={6} change={setOffset} />}
    {interactiveRange && rows.length > 1 && <div className="mc-multiple-range" aria-label={say("Khoảng thời gian chung", "Shared time range")}>
      <ResponsiveContainer width="100%" height={50} minWidth={0}><LineChart data={rows}>
        <Brush dataKey="label" height={24} stroke="var(--mc-green)" fill="var(--mc-surface)" travellerWidth={8}
          startIndex={range.start ?? 0} endIndex={range.end ?? rows.length - 1}
          onChange={(next) => setRange({ start: next.startIndex, end: next.endIndex })} />
      </LineChart></ResponsiveContainer>
    </div>}
  </div>;
}
