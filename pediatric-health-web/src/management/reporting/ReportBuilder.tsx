import { useSavedState, stateRules as rules } from "../state/screenState";
import { useCallback, useMemo, useRef, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { periodIsValid, readRows, type Row } from "../network/client";
import { useWords } from "../state/locale";
import { useRead } from "../state/resources";
import { useForecastJob } from "../forecasting/ForecastJob";
import { can } from "../security/authority";
import { useOperator } from "../security/Identity";
import { Field, ReadStatus, Failure, Empty } from "../interface/Elements";
import { RecordGrid, csvContent, saveDownload } from "../interface/RecordGrid";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { ChartDisplay, rankedViews, timelineViews, annualViews } from "../interface/ChartDisplay";
import { printableReportColumns, reportColumnLabel, reportSummary } from "./reportPresentation";
import { loadReport, reportHtml, type ReportKind } from "./reportData";
import { ReportChartDownload } from "./ReportChartDownload";
import { ReportChartToolbar } from "./ReportChartToolbar";
import { PdfExportButton } from "./PdfExport";
import { figureImages } from "./PdfChartExport";
import { isPdfIdentifierKey, pdfCategory, pdfChartText, pdfDate, pdfDiseaseName, pdfSource, pdfText, pdfValue } from "./pdfLabels";
import { chartLabel } from "../interface/Plot";
import "./report-studio.css";

const reportTypes = [
  { id: "calendar", vi: "Tháng / năm", en: "Month / year", permission: "feature.reports", description: ["Theo dõi số lượt bệnh viện qua các tháng.", "Hospital encounters over historical months."] },
  { id: "age", vi: "Nhóm tháng tuổi", en: "Age months", permission: "feature.reports", description: ["Phân bố nhóm bệnh theo khoảng tháng tuổi.", "Disease groups within age-month intervals."] },
  { id: "groups", vi: "Theo nhóm bệnh", en: "Disease periods", permission: "feature.reports", description: ["Số lượt từng nhóm bệnh trong các kỳ đã nhập.", "Disease encounters across imported periods."] },
  { id: "leading", vi: "Tổng quan nhóm bệnh", en: "Leading diseases", permission: "feature.reports", description: ["Các nhóm bệnh có nhiều lượt trong lịch sử đã nhập.", "Leading groups in the imported history."] },
  { id: "annual", vi: "Tổng lượt theo năm", en: "Annual totals", permission: "feature.reports", description: ["Tổng hợp số lượt theo năm quan sát.", "Encounters by observed year."] },
  { id: "seasonal", vi: "Nhóm bệnh theo mùa", en: "Seasonal", permission: "feature.seasonal", description: ["Số lượt theo nhóm bệnh và mùa trong dữ liệu đã nhập.", "Disease encounters by season in imported data."] },
  { id: "forecast", vi: "Dự báo số ca", en: "Case forecast", permission: "feature.forecast", description: ["Xem kết quả dự báo đã lưu, không chạy dự báo mới.", "Review stored forecasts without running a new forecast."] },
] as const;
const monthName = (period: string, language: "vi" | "en") => `${language === "vi" ? "Tháng" : "Month"} ${period.slice(5)}/${period.slice(0, 4)}`;

export default function ReportBuilder() {
  const { say, language } = useWords(), { operator } = useOperator();
  const { completedId } = useForecastJob();
  const [kind, setKind] = useSavedState<ReportKind>('report-kind', 'calendar', rules.oneOf(reportTypes.filter(item => can(operator!, item.permission)).map(item => item.id))), [from, setFrom] = useSavedState('from', '', rules.period), [to, setTo] = useSavedState('to', '', rules.period);
  const [forecastPeriod, setForecastPeriod] = useSavedState('forecast-period', '', rules.period), [disease, setDisease] = useSavedState('disease', '', rules.text(512));
  const [top, setTop] = useSavedState('top', 10, rules.oneOf([5,8,10])), [chartOrder, setChartOrder] = useSavedState('chart-order', 'value', rules.oneOf(['value','source']));
  const [format, setFormat] = useSavedState('format', 'csv', rules.oneOf(['csv','html','pdf'])), [printSummary, setPrintSummary] = useSavedState('print-summary', true, rules.boolean), [printTable, setPrintTable] = useSavedState('print-table', true, rules.boolean);
  const [exportFailure, setExportFailure] = useState<unknown>();
  const [gridView, setGridView] = useState<{ source: Row[]; rows: Row[] }>();
  const [gridPage, setGridPage] = useState<{ source: Row[]; rows: Row[]; offset: number }>();
  const selected = reportTypes.find((item) => item.id === kind)!;
  const supportedPeriod = !["leading", "seasonal", "forecast"].includes(kind);
  const diseaseFilterAvailable = kind !== "calendar" && kind !== "annual";
  const periods = useRead("reports-period-catalogue", (signal) => readRows("/api/dashboard/periods", { data_type: "predict_current" }, signal));
  const observedPeriods = useMemo(() => [...new Set((periods.value || []).map((row) => String(row.period)).filter(periodIsValid))].sort(), [periods.value]);
  const forecasts = useRead(["reports-stored-forecast-periods", completedId], (signal) => loadReport("forecast", "", "", signal), kind === "forecast" && can(operator!, "feature.forecast"));
  const forecastPeriods = useMemo(() => [...new Set((forecasts.value || []).map((row) => String(row.forecast_period)).filter(periodIsValid))].sort(), [forecasts.value]);
  const activeForecast = forecastPeriods.includes(forecastPeriod) ? forecastPeriod : forecastPeriods.at(-1) || "";
  const historicalValid = (!from || (periodIsValid(from) && (!observedPeriods.length || observedPeriods.includes(from)))) &&
    (!to || (periodIsValid(to) && (!observedPeriods.length || observedPeriods.includes(to)))) && (!from || !to || from <= to);
  const valid = kind === "forecast" ? Boolean(activeForecast) : !supportedPeriod || historicalValid;
  const history = useRead(["report", kind, from, to], (signal) => loadReport(kind, from, to, signal), kind !== "forecast" && valid && can(operator!, selected.permission));
  const scopedForecast = useMemo(() => forecasts.value?.filter((row) => row.forecast_period === activeForecast), [forecasts.value, activeForecast]);
  const data = kind === "forecast" ? { ...forecasts, value: scopedForecast } : history;
  const records = useMemo(() => (data.value || []).filter((row) => !diseaseFilterAvailable || !disease || String(row.disease_group || "").toLocaleLowerCase().includes(disease.toLocaleLowerCase())), [data.value, diseaseFilterAvailable, disease]);
  const keys = useMemo(() => [...new Set(records.flatMap(Object.keys))], [records]);
  const headers = useMemo(() => Object.fromEntries(keys.map((key) => [key, reportColumnLabel(key, language)])), [keys, language]);
  const columns = useMemo(() => keys.map((key) => ({ key, label: headers[key] })), [keys, headers]);
  const captureGrid = useCallback((rows: Row[]) => setGridView({ source: records, rows }), [records]);
  const capturePage = useCallback((rows: Row[], offset: number) => setGridPage({ source: records, rows, offset }), [records]);
  const csvRows = gridView?.source === records ? gridView.rows : records;
  const summary = reportSummary(records);
  const temporal = kind === "calendar" || kind === "annual";
  const measure = keys.includes("case_count") ? "case_count" : keys.includes("predicted_cases") ? "predicted_cases" : undefined;
  const chartRows = useMemo(() => {
    const rows = records.map((row) => ({ ...row, label: temporal ? row.period ?? row.year : `${row.disease_group ?? ""}${row.period || row.age_bucket || row.season ? ` · ${row.period || row.age_bucket || row.season}` : ""}` }));
    if (!temporal && measure && chartOrder === "value") rows.sort((a, b) => Number(b[measure] ?? -Infinity) - Number(a[measure] ?? -Infinity));
    return rows;
  }, [records, temporal, measure, chartOrder]);
  const hasChart = Boolean(measure && records.some((row) => typeof row[measure] === "number" && Number.isFinite(row[measure] as number)));
  const title = say(selected.vi, selected.en);
  const number = (value: number) => value.toLocaleString(language === "vi" ? "vi-VN" : "en");
  const metrics = [
    ...(summary.total != null ? [{ label: say("Tổng lượt trong kết quả", "Encounters in these results"), value: number(summary.total) }] : []),
    ...(summary.groups != null ? [{ label: say("Nhóm bệnh trong kết quả", "Disease groups in results"), value: number(summary.groups) }] : []),
    { label: kind === "calendar" ? say("Kỳ có dữ liệu", "Observed periods") : say("Dòng dữ liệu", "Result rows"), value: number(kind === "calendar" ? summary.observed : records.length) },
  ];
  const scopeCaption = summary.range || say("Theo điều kiện đã chọn", "Selected filters");
  const caption = `${scopeCaption}${summary.missing ? say(` · ${summary.missing} tháng chưa có dữ liệu quan sát; ô trống không phải 0 lượt.`, ` · ${summary.missing} unobserved months; empty cells are not zero encounters.`) : ""}`;
  const chartRoot = useRef<HTMLDivElement>(null), sourceRevision = useRef({ source: data.value, revision: 0 });
  if (sourceRevision.current.source !== data.value) sourceRevision.current = { source: data.value, revision: sourceRevision.current.revision + 1 };
  function exportReport() {
    try {
      if (format === "csv") saveDownload(csvContent(csvRows, keys, keys.map((key) => headers[key])), `graduation-report-${kind}.csv`, "text/csv;charset=utf-8");
      else saveDownload(reportHtml(title, keys, records, headers, language, caption, { table: printTable, summary: printSummary, metrics }), `graduation-report-${kind}.html`, "text/html;charset=utf-8");
      setExportFailure(undefined);
    } catch (error) { setExportFailure(error); }
  }
  function periodField(label: string, value: string, change: (value: string) => void, beginning: boolean) {
    return <Field label={label}>{observedPeriods.length ? <select value={value} onChange={(event) => change(event.target.value)}>
      <option value="">{beginning ? say("Đầu dữ liệu", "First available month") : say("Cuối dữ liệu", "Last available month")}</option>
      {observedPeriods.map((period) => <option key={period} value={period}>{monthName(period, language)}</option>)}
    </select> : <input type="month" value={value} onChange={(event) => change(event.target.value)} />}</Field>;
  }
  const table = <RecordGrid stateKey={`ReportBuilder-RecordGrid-0:${kind}`} title={say("Bảng báo cáo", "Report data")} records={records} columns={columns} exportable={false} onRowsChange={captureGrid} onPageChange={capturePage} />;
  const pdfExport = () => {
    const root = chartRoot.current;
    const printable = printableReportColumns(keys);
    const rowIdentity = (row: Row) => ({
      icdCode: typeof row.icd_code === "string" ? row.icd_code : undefined,
      groupCode: row.report_group_code != null ? String(row.report_group_code)
        : row.disease_group_id != null ? String(row.disease_group_id)
        : row.group_id != null ? String(row.group_id) : undefined,
    });
    const tableCells = (rows: Row[]) => rows.map(row => printable.map(key => pdfValue(row[key], key, language, undefined, rowIdentity(row))));
    const titleKeys = { calendar: "reportCalendar", age: "reportAge", groups: "reportGroups", leading: "reportLeading",
      annual: "reportAnnual", seasonal: "reportSeasonal", forecast: "reportForecast" } as const;
    const printTitle = pdfText(language, titleKeys[kind]);
    const source = gridPage?.source === records ? gridPage : { rows: csvRows.slice(0, 20), offset: 0 };
    const chartCaption = measure ? headers[measure] : "";
    const printMetrics = metrics.filter(item => item.label !== say("Dòng dữ liệu", "Result rows"));
    const printScope = summary.range?.split(" – ") ?? [];
    const formatText = pdfChartText(language, chartRows.map(row => {
      const label = String(row.label ?? "");
      const group = "disease_group" in row && typeof row.disease_group === "string" ? row.disease_group : "";
      const suffix = label.slice(group.length).split(" · ").filter(Boolean).map(value => pdfCategory(value, language));
      return [chartLabel(label, language), group && label.startsWith(group)
        ? [pdfDiseaseName(group, language, undefined, rowIdentity(row)), ...suffix].join(" · ") : pdfCategory(label, language)] as const;
    }));
    const chartFirst = temporal || kind === "leading" || kind === "forecast";
    return {
      identity: [JSON.stringify(records), JSON.stringify(csvRows), source.offset, kind, from, to, activeForecast, disease, top, chartOrder,
        root?.querySelector("select")?.value, root?.querySelector(".recharts-brush-texts")?.textContent],
      report: {
        title: printTitle, language, kind: "summary" as const, defaultScope: "all" as const,
        preferredContent: chartFirst && hasChart ? "chart" as const : "table" as const,
        metrics: printMetrics,
        notes: kind === "forecast" ? [pdfText(language, "forecastNotObserved")] : summary.missing ? [pdfText(language, "periodNotObserved")] : [],
        source: pdfSource(language, kind === "forecast" ? "forecast" : "encounters"),
        filters: [
          ...(supportedPeriod && (from || to) ? [
            ...(from ? [{ label: say("Từ kỳ", "From period"), value: pdfDate(from, language) }] : []),
            ...(to ? [{ label: say("Đến kỳ", "To period"), value: pdfDate(to, language) }] : []),
          ] : printScope.length ? [{ label: say("Kỳ dữ liệu", "Data period"), value: [...new Set(printScope)].map(period => /^\d{4}-\d{2}$/.test(period) ? pdfDate(period, language) : period).join(" – ") }] : []),
          ...(disease && diseaseFilterAvailable ? [{ label: say("Nhóm bệnh", "Disease filter"), value: disease }] : [])],
        tables: [{ title: say("Bảng số liệu", "Data table"), columns: printable.map(key => headers[key].replace(/ \(%\)$/, "")),
          numeric: printable.flatMap((key, index) => !isPdfIdentifierKey(key) && records.some(row => typeof row[key] === "number") ? [index] : []),
          total: csvRows.length, page: tableCells(source.rows), offset: source.offset,
          rows: async (limit: number) => tableCells(csvRows.slice(0, limit)),
          slice: async (offset: number, limit: number) => ({
            rows: tableCells(csvRows.slice(offset, offset + limit)),
            total: csvRows.length,
          }) }],
        figures: hasChart && root ? [{ title: printTitle, description: !temporal ? `${chartCaption} · ${say(`${top} mục đứng đầu`, `Top ${top} entries`)}` : chartCaption,
          images: () => figureImages(root, printTitle, "", true, language, formatText) }] : undefined,
      },
    };
  };
  return <div className="mc-report-studio">
    <div className="mc-report-workbench">
      <section className="mc-report-config" aria-label={say("Cấu hình báo cáo", "Report configuration")}>
        <h2>{say("Cấu hình báo cáo", "Report configuration")}</h2>
        <form onSubmit={(event) => { event.preventDefault(); if (valid) data.reload(); }}>
          <fieldset><legend>{say("Mẫu báo cáo", "Report template")}</legend>
            <Field label={say("Loại báo cáo", "Report type")}><select value={kind} onChange={(event) => { setKind(event.target.value as ReportKind); setDisease(""); setExportFailure(undefined); }}>
              {reportTypes.map((item) => <option key={item.id} value={item.id} disabled={!can(operator!, item.permission)}>{say(item.vi, item.en)}</option>)}
            </select></Field><p>{say(selected.description[0], selected.description[1])}</p>
          </fieldset>
          <fieldset><legend>{say("Phạm vi dữ liệu", "Data scope")}</legend>
            <p className="mc-report-source">{kind === "forecast" ? say("Kết quả Forecast đã lưu", "Stored Forecast results") : say("Dữ liệu bệnh viện đã nhập", "Imported hospital data")}</p>
            {kind === "forecast" ? <Field label={say("Tháng dự báo", "Forecast month")}><select disabled={forecasts.loading || Boolean(forecasts.error) || !forecastPeriods.length} value={activeForecast} onChange={(event) => setForecastPeriod(event.target.value)}>
              {!forecastPeriods.length && <option value="">{forecasts.loading ? say("Đang tải tháng dự báo…", "Loading forecast months…") : forecasts.error ? say("Chưa tải được tháng dự báo", "Forecast months could not be loaded") : say("Chưa có kết quả dự báo", "No stored forecast results")}</option>}
              {forecastPeriods.map((period) => <option key={period} value={period}>{monthName(period, language)}</option>)}
            </select></Field> : supportedPeriod ? <div className="mc-report-months">
              {periodField(say("Từ tháng", "From month"), from, setFrom, true)}
              {periodField(say("Đến tháng", "Through month"), to, setTo, false)}
            </div> : <p>{say("Sử dụng toàn bộ lịch sử đã nhập.", "Uses the full imported history.")}</p>}
            {supportedPeriod && <Failure error={periods.error} retry={periods.reload} />}
          </fieldset>
          {diseaseFilterAvailable && <fieldset><legend>{say("Lọc nhóm bệnh", "Disease filter")}</legend><Field label={say("Lọc nhóm bệnh", "Disease filter")}><input value={disease} onChange={(event) => setDisease(event.target.value)} placeholder={say("Nhập tên nhóm bệnh…", "Disease group name…")} /></Field></fieldset>}
          <fieldset><legend>{say("Nội dung xuất", "Export content")}</legend>
            <Field label={say("Định dạng báo cáo", "Report format")}><select value={format} onChange={(event) => setFormat(event.target.value)}><option value="csv">CSV</option><option value="html">{say("HTML in được", "Printable HTML")}</option><option value="pdf">PDF</option></select></Field>
            {format === "html" ? <div className="mc-report-content-choices">
              <label><input type="checkbox" checked={printSummary} onChange={(event) => setPrintSummary(event.target.checked)} />{say("Tóm tắt số liệu", "Summary")}</label>
              <label><input type="checkbox" checked={printTable} onChange={(event) => setPrintTable(event.target.checked)} />{say("Bảng số liệu", "Data table")}</label>
            </div> : format === "csv" && <p>{say("CSV gồm các dòng phù hợp trong bảng, giữ tìm kiếm và sắp xếp.", "CSV includes matching table rows, preserving search and ordering.")}</p>}
          </fieldset>
          {!valid && kind !== "forecast" && <p role="alert">{say("Khoảng tháng không hợp lệ. Chọn các tháng đã có dữ liệu theo đúng thứ tự.", "Invalid month range. Choose observed months in chronological order.")}</p>}
          <button className="mc-primary mc-report-preview-action" type="submit" disabled={!valid || data.loading}><RefreshCw size={16} />{data.loading ? say("Đang lấy dữ liệu…", "Loading report…") : say("Tải lại", "Reload")}</button>
        </form>
      </section>
      <section className="mc-report-preview" aria-label={say("Xem trước báo cáo", "Report preview")}>
        <header className="mc-report-preview-heading"><h2>{title}</h2><p>{scopeCaption}</p></header>
        <ReadStatus data={data}>
          {!valid && kind !== "forecast" ? <Empty>{say("Chọn phạm vi hợp lệ để xem báo cáo.", "Choose a valid range to preview the report.")}</Empty> : !records.length ? <Empty>{say("Chưa có dữ liệu phù hợp với cấu hình này.", "No data matches this report configuration.")}</Empty> : <>
            <dl className="mc-report-preview-summary" aria-label={say("Tổng quan báo cáo", "Report overview")}>{metrics.map((metric) => <div key={metric.label}><dt>{metric.label}</dt><dd>{metric.value}</dd></div>)}</dl>
            {summary.missing > 0 && <p className="mc-report-missing" role="status">{say(`${summary.missing} tháng chưa có dữ liệu quan sát. Các tháng này hiển thị khoảng trống, không được coi là 0 lượt.`, `${summary.missing} months have no observations. They appear as gaps, not zero encounters.`)}</p>}
            <div className="mc-report-downloads" aria-label={say("Xuất báo cáo", "Report downloads")}>
              {format === "pdf" ? <PdfExportButton capture={pdfExport} label={say("Xuất báo cáo PDF", "Export PDF report")}
                filename={`graduation-report-${kind}`} extraPermissions={[selected.permission]} disabled={!valid || data.loading} />
                : <button type="button" className="mc-primary" title={say(`Xuất ${format === "csv" ? csvRows.length : records.length} dòng dữ liệu`, `Export ${format === "csv" ? csvRows.length : records.length} data rows`)} disabled={format === "csv" ? !csvRows.length : !printSummary && !printTable} onClick={exportReport}><Download size={16} />{format === "csv" ? say("Xuất CSV", "Export CSV") : say("Xuất bản in HTML", "Export printable HTML")}</button>}
              {hasChart && <ReportChartDownload key={`${kind}/${from}/${to}/${activeForecast}/${disease}/${top}/${chartOrder}/${language}/${sourceRevision.current.revision}`} root={chartRoot} filename={`graduation-report-${kind}-${kind === "forecast" ? activeForecast : from || "all"}-${to || "all"}`}
                metadata={{ title, caption: `${caption} · ${headers[measure!]}${!temporal ? ` · Top ${top}` : ""}`, annotations: !temporal ? chartRows.slice(0, top).map((row) => `${row.label}: ${row[measure!] == null ? "—" : Number(row[measure!]).toLocaleString(language === "vi" ? "vi-VN" : "en")} ${headers[measure!]}`) : undefined }} />}
            </div>
            <Failure error={exportFailure} />
            {hasChart && <div className="mc-report-chart-section" ref={chartRoot}>
              <ChartDisplay stateKey={`ReportBuilder-ChartDisplay-0:${kind}`} key={kind} categoryKind={temporal ? kind === "calendar" ? "period" : "year" : kind === "leading" ? "disease" : "item"} title={say("Biểu đồ báo cáo", "Report chart")} records={chartRows} previewLimit={top} views={kind === "calendar" ? timelineViews : kind === "annual" ? annualViews : rankedViews} colorByCategory={!temporal} dimensions={[{ key: measure!, label: headers[measure!] }]}
                scopeLabel={caption} pdfPermission={selected.permission}
                renderToolbar={(choice, actions) => <ReportChartToolbar choice={choice} actions={actions} temporal={temporal} top={top} changeTop={setTop} order={chartOrder} changeOrder={setChartOrder} />} />
            </div>}
            {hasChart ? <ChartDataDetails stateKey="ReportBuilder-ChartDataDetails-0" title={say("Bảng báo cáo", "Report data")}>{table}</ChartDataDetails> : table}
          </>}
        </ReadStatus>
        <footer>{say("CSV/HTML xuất số liệu. PNG/SVG xuất biểu đồ đang xem.", "CSV/HTML export data. PNG/SVG export the displayed chart.")}</footer>
      </section>
    </div>
  </div>;
}
