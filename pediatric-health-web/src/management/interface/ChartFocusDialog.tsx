import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X, RotateCcw } from "lucide-react";
import type { PlotProps, ChartMode } from "./chartTypes";
import { RecordGrid } from "./RecordGrid";
import { ChartDataDetails } from "./ChartDataDetails";
import { Field } from "./Elements";
import { normalized } from "../network/client";
import { useWords } from "../state/locale";
import { useSavedState, useScreenMemory, stateRules as rules } from "../state/screenState";
import { calendarRecords, chartCategory, chartLimit, chartLimits, timeCategory } from "./chartPolicy";
import { exactDecimal } from "../reporting/pdfLabels";
import "./chart-focus.css";

export function ChartFocusDialog({ plot, renderChart, close }: {
  plot: PlotProps; renderChart: (props: PlotProps) => ReactNode; close: () => void;
}) {
  const { say, language } = useWords();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const memory = useScreenMemory(), key = `focus:${plot.stateKey || plot.title}`;
  const category = chartCategory(plot), temporal = timeCategory(category);
  const diseaseSeries = temporal && plot.seriesKind === "disease";
  const wholeComposition = plot.mode === "donut" || plot.allowedModes?.includes("packed-bubble") || plot.mode === "packed-bubble";
  const modes: ChartMode[] = plot.allowedModes || (plot.diverging ? [plot.mode || "bar"] : temporal
    ? [plot.mode || "line", "line", "area", ...(category === "period" && diseaseSeries ? ["small-multiples" as const] : [])]
    : plot.mode === "combo" ? ["combo", "grouped"] : ["grouped", "stacked", "lollipop"].includes(plot.mode || "")
      ? [plot.mode!, plot.mode === "lollipop" ? "grouped" : "lollipop"] : plot.mode === "donut" ? ["donut", "bar"]
        : [plot.mode === "treemap" ? "treemap" : "bar", plot.mode === "treemap" ? "bar" : "treemap"]);
  const [search, setSearch] = useSavedState(key + ":search", "", rules.text(200), memory?.tableSearch !== false);
  const [limit, setLimit] = useSavedState(key + ":limit", chartLimit(plot.previewLimit), rules.oneOf(chartLimits));
  const [mode, setMode] = useSavedState<ChartMode>(key + ":mode", plot.mode || "line", rules.oneOf([plot.mode || "line", ...modes]), !plot.focusFollowsView);
  const effectiveMode = plot.focusFollowsView ? plot.mode || "line" : mode;
  const [from, setFrom] = useSavedState(key + ":from", "", rules.period), [to, setTo] = useSavedState(key + ":to", "", rules.period);
  const [legend, setLegend] = useSavedState(key + ":legend", plot.mode === "donut" || plot.showLegend !== false, rules.boolean);
  const [sort, setSort] = useSavedState(key + ":sort", "source", rules.oneOf(["source","label","value"]));
  useEffect(() => {
    const focused = document.activeElement as HTMLElement | null;
    const node = dialog.current!; node.showModal(); node.querySelector<HTMLButtonElement>("button")?.focus();
    return () => { node.close(); focused?.focus(); };
  }, []);
  const filterPeriods = category === "period" && !plot.scopeIsFinal;
  const chronological = calendarRecords(plot).filter(row => !filterPeriods || ((!from || String(row.label) >= from) && (!to || String(row.label) <= to)));
  const matches = (label: unknown) => normalized(String(label ?? "")).includes(normalized(search));
  const matching = chronological.filter(row => diseaseSeries || matches(row.label));
  const rankable = !temporal && category !== "fixed" && !wholeComposition;
  if (sort !== "source" && rankable) matching.sort((a, b) => sort === "label" ? String(a.label).localeCompare(String(b.label), "vi") : Number(b[plot.dimensions[0].key] ?? -Infinity) - Number(a[plot.dimensions[0].key] ?? -Infinity));
  const matchingSeries = diseaseSeries ? plot.dimensions.filter(item => matches(item.label)) : plot.dimensions;
  const dimensions = !plot.scopeIsFinal && diseaseSeries && effectiveMode !== "small-multiples" ? matchingSeries.slice(0, limit) : matchingSeries;
  const visible = wholeComposition || category === "fixed" ? plot.records : temporal ? chronological
    : plot.scopeIsFinal ? matching : matching.slice(0, limit);
  const showLimit = !plot.scopeIsFinal && ((rankable && plot.records.length > 5) || (diseaseSeries && effectiveMode !== "small-multiples" && plot.dimensions.length > 5));
  const limitLabel = category === "locality" ? say("Số địa phương", "Locality limit") : category === "disease" || diseaseSeries ? say("Số nhóm bệnh", "Disease group limit") : say("Số mục hiển thị", "Displayed items");
  const zoom = category === "period" && visible.length > 12;
  const modeNames: Record<ChartMode, string> = {
    line: say("Đường", "Line"), area: say("Miền", "Area"), bar: say("Thanh xếp hạng", "Ranked bars"), donut: say("Tròn", "Donut"),
    combo: say("Cột và đường", "Columns and line"), grouped: say("Thanh so sánh", "Grouped bars"), stacked: say("Thanh xếp chồng", "Stacked bars"), lollipop: say("So sánh điểm", "Lollipop"), treemap: say("Ô diện tích", "Treemap"),
    "small-multiples": say("Biểu đồ riêng từng nhóm", "Small multiples"),
    "packed-bubble": say("Vòng tròn phân bố", "Packed Bubble"),
  };
  function reset() { setSearch(""); setFrom(""); setTo(""); setLimit(chartLimit(plot.previewLimit)); setMode(plot.mode || "line"); setLegend(plot.showLegend !== false); setSort("source"); }
  return <dialog className="mc-modal mc-chart-focus" ref={dialog} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); close(); }}>
    <header><div><h2 id={titleId}>{plot.title}</h2><p>{plot.dimensions.length === 1 ? plot.dimensions[0].label : say(`${plot.dimensions.length} chuỗi dữ liệu`, `${plot.dimensions.length} data series`)}{plot.dimensions[0]?.unit ? ` (${plot.dimensions[0].unit})` : ""}</p></div>
      <button type="button" aria-label={say("Đóng biểu đồ", "Close chart")} onClick={close}><X size={20} /></button>
    </header>
    <div className="mc-modal-body mc-focus-content">
      {plot.renderCanvas ? renderChart(plot) : <>
      <div className="mc-focus-toolbar">
        {!plot.focusFollowsView && <Field label={say("Kiểu biểu đồ", "Chart type")}><select value={mode} onChange={(event) => setMode(event.target.value as ChartMode)}>{[...new Set([plot.mode || "line", ...modes])].map((value) => <option key={value} value={value}>{modeNames[value]}</option>)}</select></Field>}
        <Field label={diseaseSeries ? say("Tìm nhóm bệnh", "Find disease group") : temporal || wholeComposition || category === "fixed" ? say("Tìm trong bảng dữ liệu", "Search data table") : say("Tìm trong biểu đồ", "Search chart")}><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={say("Nhập tên để tìm…", "Search by name…")} /></Field>
        {showLimit && <Field label={limitLabel}><select value={limit} onChange={event => setLimit(Number(event.target.value))}>{chartLimits.map(count => <option key={count} value={count}>Top {count}</option>)}</select></Field>}
        {rankable && <Field label={say("Sắp xếp", "Sort")}><select value={sort} onChange={event => setSort(event.target.value)}><option value="source">{say("Thứ tự hiện tại", "Source order")}</option><option value="value">{say("Giá trị giảm dần", "Value descending")}</option><option value="label">{say("Theo tên", "Name")}</option></select></Field>}
        {filterPeriods && <><Field label={say("Từ kỳ", "From period")}><input type="month" value={from} onChange={(event) => setFrom(event.target.value)} /></Field><Field label={say("Đến kỳ", "Through period")}><input type="month" value={to} onChange={(event) => setTo(event.target.value)} /></Field></>}
        <label className="mc-checkbox"><input type="checkbox" checked={legend} onChange={(event) => setLegend(event.target.checked)} />{say("Chú thích", "Legend")}</label>
        <button type="button" onClick={reset}><RotateCcw size={16} />{say("Đặt lại", "Reset view")}</button>
      </div>
      {filterPeriods && from && to && from > to ? <p role="alert">{say("Khoảng kỳ không hợp lệ.", "Invalid period interval.")}</p> :
        <div className="mc-focus-canvas">{dimensions.length ? renderChart({ ...plot, records: visible, dimensions, mode: effectiveMode, showLegend: legend, horizontal: plot.focusFollowsView ? plot.horizontal : !temporal && mode === "bar" && !plot.diverging, interactiveRange: zoom, animate: false }) : <p className="mc-empty">{say("Không có nhóm phù hợp.", "No matching series.")}</p>}</div>}
      {wholeComposition && <p className="mc-muted">{say("Tìm kiếm áp dụng cho bảng số liệu bên dưới.", "Search applies to the data table below.")}</p>}
      {zoom && <p className="mc-muted">{say("Kéo thanh dưới biểu đồ để thu/phóng khoảng thời gian.", "Drag the lower range control to zoom or pan through time.")}</p>}
      <ChartDataDetails stateKey={`${plot.stateKey || plot.title}:ChartFocusDialog-ChartDataDetails-0`} title={say("Dữ liệu biểu đồ", "Chart data")}>
        <RecordGrid stateKey={`${plot.stateKey || plot.title}:ChartFocusDialog-RecordGrid-0`} title={say("Dữ liệu biểu đồ", "Chart data")} records={matching}
          pdf={{ source: plot.pdfSource, permission: plot.pdfPermission }}
          columns={[{ key: "label", label: temporal ? say("Kỳ", "Period") : say("Nhóm", "Group") }, ...(plot.scopeIsFinal && dimensions.length ? dimensions : plot.dimensions).map((item) => ({
            key: item.key, label: item.label,
            pdf: plot.pdfExactValues ? { value: (row: PlotProps["records"][number]) => {
              const value = row[item.key];
              return typeof value === "number" && Number.isFinite(value) ? exactDecimal(value, language) : "—";
            } } : undefined,
          }))]} exportLabels />
      </ChartDataDetails>
      </>}
    </div>
  </dialog>;
}
