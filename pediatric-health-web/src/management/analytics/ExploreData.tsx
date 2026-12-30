import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChartColumn, Download, RefreshCw, Table2, X } from "lucide-react";
import { gateway, type Query, type Row } from "../network/client";
import { splitDiseaseLabel } from "../../lib/disease";
import { useWords } from "../state/locale";
import { useRead, useTask } from "../state/resources";
import { useDatasetRevision } from "../state/AnalyticsReadScope";
import { useSavedState, stateRules as rules } from "../state/screenState";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { ChartDisplay, annualViews, rankedViews } from "../interface/ChartDisplay";
import { Empty, Failure, Field, ReadStatus } from "../interface/Elements";
import { csvContent, RecordGrid, saveDownload, type GridSort } from "../interface/RecordGrid";
import { pdfText } from "../reporting/pdfLabels";
import { explorationColumns, detailPresentation } from "./explorePresentation";
import "./explore-data.css";

type View = "seasonal" | "age" | "monthly" | "gender" | "trend" | "annual" | "areas" | "dashboard";
type Scope = { kind?: "groups" | "icd"; view: View; filters?: Query; stateKey?: string;
  codes?: string[]; selectedGroups?: string[]; fixedGroups?: string[]; enabled?: boolean };
type Result = { items: Row[]; total: number; scope_count: number; scope_cases: number; offset: number;
  details: Row[]; first_period?: string; last_period?: string; observed_periods: string[] };

const empty: Row[] = [];
const defaultSort: GridSort = { key: "case_count", ascending: false };
function explorationQuery(kind: string, view: View, filters: Query, codes: string[], groups: string[]) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value != null && value !== "") params.set(key, String(value));
  }
  codes.forEach(code => params.append("codes", code));
  groups.forEach(group => params.append("groups", "g:" + group));
  return `/api/analytics/explore/${kind}/${view}?${params}`;
}

function load(url: string, query: Query = {}, signal?: AbortSignal) {
  return gateway.send<Result>(url + (url.endsWith("?") ? "" : "&") + new URLSearchParams(
    Object.entries(query).filter(([, value]) => value != null && value !== "").map(([key, value]) => [key, String(value)]),
  ), { signal });
}

export function ExploreData(props: Scope) {
  const { say } = useWords();
  const title = say("Toàn bộ số liệu", "All data");
  const key = `explore:${props.kind ?? "groups"}:${props.view}:${props.stateKey ?? "main"}`;
  if (props.enabled === false) return null;
  return <div className="mc-explore-data">
    <ChartDataDetails title={say("Trong phạm vi đang lọc", "Current filter scope")} label={title} heading={title}
      icon={<Table2 size={18} />} summary={say("Tra cứu, lọc và xuất toàn bộ số liệu trong phạm vi hiện tại.", "Search, filter and export all data in the current scope.")}
      stateKey={key} mountOnDemand>
      <ExplorePanel {...props} title={title} memoryKey={key} />
    </ChartDataDetails>
  </div>;
}

function ExplorePanel({ kind = "groups", view, filters = {}, codes = [], selectedGroups, fixedGroups = [], title, memoryKey }:
  Scope & { title: string; memoryKey: string }) {
  const { say, language } = useWords();
  const canSelectScope = codes.length > 0 || selectedGroups !== undefined;
  const [mode, setMode] = useSavedState(memoryKey + ":mode", "selected", rules.oneOf(["selected", "all"]));
  const selected = canSelectScope && mode === "selected";
  const dataUrl = explorationQuery(kind, view, filters, selected ? codes : [], selected ? selectedGroups ?? fixedGroups : fixedGroups);
  const allowed = !selected || selectedGroups === undefined || selectedGroups.length > 0;
  const [search, setSearch] = useSavedState(memoryKey + ":search", "", rules.text(200));
  const [settled, setSettled] = useState(search);
  useEffect(() => { const timer = setTimeout(() => setSettled(search), 250); return () => clearTimeout(timer); }, [search]);
  const [size, setSize] = useSavedState(memoryKey + ":size", 20, rules.oneOf([20, 50, 100]));
  const columns = explorationColumns(say, kind, view, language);
  const [sort, setSort] = useSavedState<GridSort>(memoryKey + ":sort", defaultSort, (value): value is GridSort => {
    const candidate = value as GridSort | null;
    return !!candidate && columns.some(column => column.key === candidate.key) && typeof candidate.ascending === "boolean";
  });
  const ordering = { search: settled, sort: sort.key, direction: sort.ascending ? "asc" : "desc" };
  const scope = JSON.stringify([dataUrl, search, size, ordering.sort, ordering.direction]);
  const [page, setPage] = useSavedState<{ scope: string; offset: number } | null>(memoryKey + ":page", null,
    (value): value is { scope: string; offset: number } | null => value === null || !!value && typeof value === "object" &&
      typeof (value as { scope?: unknown }).scope === "string" && rules.integer(0, 1000000)((value as { offset?: unknown }).offset));
  const offset = page?.scope === scope ? page.offset : 0;
  const resource = dataUrl.split("?")[0];
  const data = useRead([scope, offset], signal => load(dataUrl, { ...ordering, offset, limit: size }, signal),
    allowed && search === settled, resource);
  const waiting = data.loading || search !== settled;
  const datasetRevision = useDatasetRevision();
  const csv = useTask([scope, datasetRevision]);
  const [focus, setFocus] = useState<{ entity: string; name: string; scope: string }>();
  const [detailExport, setDetailExport] = useState<(() => void)>();
  const onDetailExportReady = useCallback((action: (() => void) | undefined) => setDetailExport(() => action), []);
  const dialog = useRef<HTMLDialogElement>(null);
  const previousFocus = useRef<HTMLButtonElement>();
  const activeFocus = focus?.scope === scope ? focus : undefined;

  useEffect(() => {
    const node = dialog.current;
    if (!node || !activeFocus) return;
    if (!node.open) node.showModal();
    node.querySelector<HTMLButtonElement>("[data-dialog-close]")?.focus({ preventScroll: true });
    return () => { if (node.open) node.close(); };
  }, [activeFocus]);
  function closeFocus() {
    if (dialog.current?.open) dialog.current.close();
    const target = previousFocus.current;
    setFocus(undefined);
    target?.focus({ preventScroll: true });
  }
  const formatCount = (count: number) => count.toLocaleString(language === "vi" ? "vi-VN" : "en");
  return <div className="mc-explore-panel">
    <div className="mc-explore-scope-summary" aria-live="polite">
      <div><span>{kind === "icd" ? say("Mã ICD trong phạm vi", "ICD codes in scope") : say("Nhóm bệnh trong phạm vi", "Disease groups in scope")}</span><strong>{data.value ? formatCount(data.value.scope_count) : "—"}</strong></div>
      <div><span>{say("Tổng lượt trong phạm vi", "Total encounters in scope")}</span><strong>{data.value ? formatCount(data.value.scope_cases) : "—"}</strong></div>
      <div className="mc-explore-scope-note">
        {data.value?.last_period && view === "monthly" && <span>{say(`Tháng hiện tại ${data.value.last_period} · Tháng trước ${data.value.first_period}`, `Current month ${data.value.last_period} · Previous month ${data.value.first_period}`)}</span>}
        {kind === "icd" && <span>{say("Chỉ gồm các lượt có mã ICD chính.", "Includes encounters with a primary ICD code.")}</span>}
      </div>
    </div>
    <div className="mc-explore-summary" data-drilldown={view !== "dashboard" || undefined}>
      <RecordGrid records={data.value?.items ?? empty} columns={columns} title={title} exportLabels
        exportFilename={`graduation-${kind}-${view}.csv`}
        toolbarStart={canSelectScope && <Field label={say("Phạm vi bảng", "Table scope")}>
          <select value={mode} onChange={event => { setMode(event.target.value); setPage(null); }}>
            <option value="selected">{kind === "icd" ? say("Các mã đã chọn", "Selected codes") : say("Các nhóm đã chọn", "Selected groups")}</option>
            <option value="all">{kind === "icd" ? say("Tất cả mã trong phạm vi", "All codes in scope") : say("Tất cả nhóm trong phạm vi", "All groups in scope")}</option>
          </select>
        </Field>}
        toolbarEnd={<button type="button" className="mc-explore-refresh" onClick={data.reload} disabled={waiting || !allowed}>
          <RefreshCw size={15} aria-hidden="true" />{say("Tải lại bảng", "Refresh table")}
        </button>}
        actions={view === "dashboard" ? undefined : row => <button type="button" className="mc-row-analysis" data-entity={String(row.entity)} onClick={(event) => {
          const entity = String(row.entity);
          previousFocus.current = event.currentTarget;
          const code = String(row.icd_code ?? ""), name = String(row.disease_name ?? "");
          const localizedName = name ? (language === "en" ? splitDiseaseLabel(name).en || splitDiseaseLabel(name).vi : splitDiseaseLabel(name).vi || name) : "";
          const group = String(row.disease_group ?? "");
          const localizedGroup = language === "en" ? splitDiseaseLabel(group).en || splitDiseaseLabel(group).vi : splitDiseaseLabel(group).vi || group;
          setFocus({ entity, scope, name: kind === "icd" ? localizedName && localizedName !== code ? `${code} · ${localizedName}` : code : localizedGroup });
        }}><ChartColumn size={15} aria-hidden="true" />{say("Xem phân tích", "View analysis")}</button>}
        server={{ search, setSearch: value => { setSearch(value); setPage(null); },
          sort, setSort: value => { setSort(value); setPage(null); },
          size, setSize: value => { setSize(value); setPage(null); }, offset: data.value?.offset ?? offset,
          setOffset: offset => setPage({ scope, offset }), total: data.value?.total ?? 0, scopeCount: data.value?.scope_count,
          waiting, status: waiting || data.error ? <ReadStatus data={{ ...data, loading: waiting }}>{null}</ReadStatus> :
            !allowed ? <Empty>{say("Chọn ít nhất một nhóm hoặc đổi phạm vi bảng.", "Choose at least one group or change the table scope.")}</Empty> : undefined,
          exporting: csv.busy, exportRows: async () => (await csv.perform(() => load(dataUrl, { ...ordering, export_all: true })))?.value.items,
          pdfScope: `${scope}:${datasetRevision}:${data.value?.scope_cases ?? ""}`,
          pdfSlice: async (startOffset, count, signal) => {
            const expectedTotal = data.value?.total;
            const expectedScopeCount = data.value?.scope_count;
            const expectedScopeCases = data.value?.scope_cases;
            const rows: Row[] = [];
            const keys: string[] = [];
            let currentOffset = startOffset;
            while (rows.length < count) {
              signal.throwIfAborted();
              const remaining = count - rows.length;
              const limit = remaining <= 20 ? 20 : remaining <= 50 ? 50 : 100;
              const result = await load(dataUrl, { ...ordering, offset: currentOffset, limit }, signal);
              if (
                result.total !== expectedTotal ||
                result.scope_count !== expectedScopeCount ||
                result.scope_cases !== expectedScopeCases ||
                result.offset !== currentOffset ||
                !result.items.length
              ) {
                throw new Error(pdfText(language, "changed"));
              }
              const batch = result.items.slice(0, remaining);
              rows.push(...batch);
              for (const item of batch) keys.push(String(item.entity ?? ""));
              currentOffset += batch.length;
            }
            return { rows, total: expectedTotal ?? rows.length, keys };
          },
          pdfRows: async (maximum, signal) => {
            const rows: Row[] = [];
            while (rows.length < maximum) {
              const remaining = maximum - rows.length;
              const limit = remaining <= 20 ? 20 : remaining <= 50 ? 50 : 100;
              const result = await load(dataUrl, { ...ordering, offset: rows.length, limit }, signal);
              if (result.total !== data.value?.total || result.offset !== rows.length || !result.items.length) break;
              rows.push(...result.items.slice(0, remaining));
            }
            return rows;
          } }} />
      <Failure error={csv.error} />
    </div>
    {activeFocus && <dialog ref={dialog} className="mc-modal mc-explore-focus" aria-label={say("Phân tích chi tiết", "Detailed analysis")}
      onCancel={(event) => { event.preventDefault(); closeFocus(); }}>
      <header className="mc-explore-focus-header">
        <div className="mc-explore-focus-heading">
          <span className="mc-explore-focus-icon" aria-hidden="true"><ChartColumn size={18} /></span>
          <div><p>{say("Phân tích chi tiết", "Detailed analysis")}</p><h2>{activeFocus.name}</h2></div>
        </div>
        <button type="button" className="mc-icon-button" data-dialog-close aria-label={say("Đóng phân tích", "Close analysis")} onClick={closeFocus}><X size={18} /></button>
      </header>
      <div className="mc-modal-body mc-explore-focus-body">
        <ExploreDrill view={view} kind={kind} dataUrl={dataUrl} entity={activeFocus.entity} title={activeFocus.name}
          onExportReady={onDetailExportReady} />
      </div>
      <footer className="mc-explore-focus-footer">
        <span className="mc-muted">{say("Bảng dữ liệu phía sau vẫn giữ nguyên bộ lọc và vị trí hiện tại.", "The table behind this dialog keeps its current filters and position.")}</span>
        <div className="mc-explore-focus-footer-actions">
          <button type="button" disabled={!detailExport} onClick={() => detailExport?.()}><Download size={15} aria-hidden="true" />CSV</button>
          <button type="button" onClick={closeFocus}>{say("\u0110\u00f3ng", "Close")}</button>
        </div>
      </footer>
    </dialog>}
  </div>;
}

function ExploreDrill({ view, kind, dataUrl, entity, title, onExportReady }: { view: View; kind: "groups" | "icd"; dataUrl: string; entity: string; title: string; onExportReady: (action: (() => void) | undefined) => void }) {
  const { say, language } = useWords();
  const data = useRead([dataUrl, entity], signal => load(dataUrl, { entity }, signal), true, dataUrl.split("?")[0]);
  const presentation = useMemo(() => detailPresentation(view, kind, data.value?.details ?? empty, say), [view, kind, data.value, say]);
  const exportAction = useMemo(() => {
    if (!data.value?.details.length) return undefined;
    const rows = data.value.details;
    const keys = presentation.columns.map(column => column.key);
    const labels = presentation.columns.map(column => column.label);
    return () => saveDownload(csvContent(rows, keys, labels), `graduation-${kind}-${view}-detail.csv`, "text/csv;charset=utf-8");
  }, [data.value, presentation, kind, view, language]);
  useEffect(() => { onExportReady(exportAction); return () => onExportReady(undefined); }, [exportAction, onExportReady]);
  return <ReadStatus data={data}>
    {data.value?.details.length ? <>
      <DetailMetrics details={data.value.details} view={view} />
      {presentation.records.length > 0 && <ChartDisplay title={title} stateKey={`explore-chart:${kind}:${view}`}
        categoryKind={presentation.categoryKind}
        records={presentation.records} views={view === "areas" ? rankedViews : annualViews}
        dimensions={[{ key: "case_count", label: say("Lượt", "Encounters") }]} />}
      {view === "seasonal" && data.value.observed_periods.length > 0 && <Coverage periods={data.value.observed_periods} />}
      <section className="mc-explore-detail-card">
        <header><div><h3>{say("Bảng chi tiết", "Detail table")}</h3><p>{say("Có thể tìm kiếm, sắp xếp, phân trang và xuất CSV.", "Search, sort, paginate and export this detail table.")}</p></div></header>
        <RecordGrid records={data.value.details} columns={presentation.columns} title={say("Chi tiết", "Details") + " · " + title} exportLabels />
      </section>
    </> : data.value && <Empty />}
  </ReadStatus>;
}

function DetailMetrics({ details, view }: { details: Row[]; view: View }) {
  const { say, language } = useWords();
  const total = details.reduce((sum, row) => sum + (typeof row.case_count === "number" ? row.case_count : 0), 0);
  const periods = new Set(details.map(row => String(row.period ?? "")).filter(Boolean)).size;
  const label = ["monthly", "trend", "annual"].includes(view) ? say("Số kỳ", "Periods") : say("Số mục", "Items");
  const format = (value: number) => value.toLocaleString(language === "vi" ? "vi-VN" : "en");
  return <div className="mc-explore-metrics" aria-label={say("Tóm tắt phân tích", "Analysis summary")}>
    <div><span>{say("Tổng lượt", "Total encounters")}</span><strong>{format(total)}</strong></div>
    <div><span>{label}</span><strong>{format(["monthly", "trend", "annual"].includes(view) ? periods : details.length)}</strong></div>
  </div>;
}

function Coverage({ periods }: { periods: string[] }) {
  const { say } = useWords();
  const years = new Map<string, number>();
  for (const period of periods) {
    const year = period.slice(0, 4);
    years.set(year, (years.get(year) ?? 0) + 1);
  }
  return <p className="mc-muted">{say("Số tháng có dữ liệu nguồn theo năm", "Source months by year")} ·
    {" "}{[...years].map(([year, count]) => `${year} (${count}/12)`).join(" · ")}</p>;
}
