import { useMemo, type ReactNode } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import type { Row } from "../network/client";
import { useWords } from "../state/locale";
import { useAdminTheme, useChartMotion } from "../theme/AdminTheme";
import { themes } from "../theme/themes";
import { CategoryLegend } from "./CategoryLegend";
import { ChartTooltip, viewportTooltip, type TooltipPoint } from "./ChartTooltip";
import { donutSeries, type DonutSlice } from "./chartPolicy";
import type { DonutLegendOptions } from "./chartTypes";
import "./donut.css";

function DonutLayout({ chart, legend }: { chart: ReactNode; legend: ReactNode }) {
  return <div className="mc-donut">
    <div className="mc-donut-layout">
      {chart}
      {legend && <div className="mc-donut-key">{legend}</div>}
    </div>
  </div>;
}

export function DonutTooltip({ slice, field, formatLabel, unit, coordinate, fields }: {
  slice: DonutSlice;
  field: string;
  formatLabel: (value: unknown) => string;
  unit?: string;
  coordinate?: TooltipPoint;
  fields?: { key: string; label: string }[];
}) {
  const { say, language } = useWords();
  const number = new Intl.NumberFormat(language === "vi" ? "vi-VN" : "en", { maximumFractionDigits: 1 });
  return <ChartTooltip coordinate={coordinate} title={formatLabel(slice.label)} unit={unit?.trim()}
    metadata={fields?.filter(item => item.key !== field && item.key !== "share")
      .map(item => ({ label: item.label, value: String(slice[item.key] ?? "—") }))}
    rows={[
      { label: say("Số lượt", "Encounters"), value: slice[field] == null ? "—" : number.format(Number(slice[field])), color: slice.fill },
      { label: say("Tỷ trọng", "Share"), value: slice.share == null ? "—" : number.format(slice.share) + "%" },
    ]} />;
}

export function Donut({ records, valueKey, title, formatLabel, unit, legend, renderLegend, center, fields,
  paddingAngle = 2, animate = true, compact = false }: {
  records: Row[];
  valueKey: string;
  title: string;
  formatLabel: (value: unknown) => string;
  unit?: string;
  legend?: DonutLegendOptions | false;
  renderLegend?: (slices: DonutSlice[]) => ReactNode;
  center?: ReactNode;
  fields?: { key: string; label: string }[];
  paddingAngle?: number;
  animate?: boolean;
  compact?: boolean;
}) {
  const { say } = useWords();
  const { id } = useAdminTheme();
  const motion = useChartMotion(records.length);
  const slices = useMemo(() => donutSeries(records, valueKey, themes[id].dark), [records, valueKey, id]);
  return <DonutLayout chart={
    <figure className={compact ? "mc-donut-figure mc-donut-compact" : "mc-donut-figure"}
      aria-label={title} aria-roledescription={say("Biểu đồ donut", "Donut chart")}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <PieChart>
          <Pie data={slices} dataKey={valueKey} nameKey="label" innerRadius="60%" outerRadius="86%"
            startAngle={90} endAngle={-270} paddingAngle={paddingAngle} stroke="none"
            {...motion} isAnimationActive={animate && motion.isAnimationActive}>
            {slices.map((slice, index) => <Cell key={index} fill={slice.fill} />)}
          </Pie>
          <Tooltip {...viewportTooltip} content={({ active, payload, coordinate }) => {
            const slice = payload?.[0]?.payload as DonutSlice | undefined;
            return active && slice ? <DonutTooltip slice={slice} field={valueKey} formatLabel={formatLabel}
              unit={unit} coordinate={coordinate} fields={fields} /> : null;
          }} />
        </PieChart>
      </ResponsiveContainer>
      {center}
    </figure>
  } legend={renderLegend?.(slices) ?? (legend !== false && <CategoryLegend records={slices}
    valueKey={legend?.valueKey ?? valueKey} label={legend?.label ?? title}
    formatLabel={formatLabel} color={(_, index) => slices[index].fill} unit={legend?.unit ?? unit} />)} />;
}
