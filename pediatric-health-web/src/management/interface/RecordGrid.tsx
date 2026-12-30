import { isValidElement, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Download, Search, ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import { display, normalized, type Row } from "../network/client";
import { useWords } from "../state/locale";
import { Empty, Failure } from "./Elements";
import { useSavedState, useScreenMemory, stateRules as rules } from "../state/screenState";
import { PdfExportButton, usePdfSource, usePdfWorkspace } from "../reporting/PdfExport";
import { PDF_MAX_ROWS, type PdfTable, type ReportLabel } from "../reporting/pdfTypes";
import { isPdfIdentifierKey, pdfCategory, pdfFilter, pdfLabel, pdfTitle, pdfValue, workspacePdfSource } from "../reporting/pdfLabels";
import "./record-grid.css";
export interface Column<T> {
  key: keyof T & string;
  label: string;
  render?: (row: T) => ReactNode;
  pdf?: false | { label?: string; value?: (row: T) => string };
}
export type GridSort = { key: string; ascending: boolean };
export type ServerGrid = {
  search: string; setSearch: (value: string) => void;
  sort: GridSort | undefined; setSort: (value: GridSort) => void;
  size: number; setSize: (value: number) => void;
  offset: number; setOffset: (value: number) => void;
  total: number; scopeCount?: number; status?: ReactNode; waiting: boolean;
  exportRows: () => Promise<Row[] | undefined>; exporting: boolean;
  pdfRows?: (limit: number, signal: AbortSignal) => Promise<Row[]>;
  pdfSlice?: (offset: number, limit: number, signal: AbortSignal) => Promise<{ rows: Row[]; total: number; keys?: string[] }>;
  pdfScope?: string;
};
export function displayCell(value: unknown, key: string, language: "vi" | "en") {
  const identifier = /(^|_)(id|code|version|rank|year|month)$/.test(key) || key.endsWith("month_age");
  if (typeof value !== "number" || identifier || !Number.isFinite(value)) return display(value);
  const locale = language === "vi" ? "vi-VN" : "en";
  if (/(?:percent|percentage|share)$/.test(key)) {
    if (value > 0 && value < 0.01) return language === "vi" ? "<0,01%" : "<0.01%";
    return `${value.toLocaleString(locale, { maximumFractionDigits: 2 })}%`;
  }
  const isCount = /(?:^|_)(count|cases|encounters|total)$/.test(key) || key === "case_count" || key === "total_cases";
  return value.toLocaleString(locale, { maximumFractionDigits: isCount ? 0 : 2 });
}
export function pdfDisplayCell(value: unknown, key: string, language: "vi" | "en") {
  return pdfValue(value, key, language);
}
const formulaLike = (value: string) => {
  const mojibakePrefix = value.charCodeAt(0) === 0xef && value.charCodeAt(1) === 0xbc && [0x009d, 0x2039, 0x00a0, 0x008d].includes(value.charCodeAt(2));
  return /^(?:[\t\r\n]|[\s\uFEFF]*[=+@\-]|[\uFF1D\uFF0B\uFF20\uFF0D])/.test(value) || mojibakePrefix;
};
export function csvContent(rows: Row[], keys: string[], labels?: string[]) {
  const cell = (v: unknown) => {
    let value = v == null ? "" : display(v);
    if (typeof v === "string" && (formulaLike(String(value)))) value = "'" + value;
    return '"' + value.replace(/"/g, '""') + '"';
  };
  return (
    "\ufeff" +
    [labels || keys, ...rows.map((row) => keys.map((key) => row[key]))]
      .map((row) => row.map(cell).join(","))
      .join("\r\n")
  );
}
export function saveDownload(content: string, filename: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement("a");
  try {
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
export function Pager({
  start,
  count,
  total,
  change,
  size = 20,
  label,
}: {
  start: number;
  count: number;
  total: number;
  change: (offset: number) => void;
  size?: number;
  label?: string;
}) {
  const { say } = useWords();
  return (
    <div className="mc-pager" role="navigation" aria-label={label || say("Phân trang", "Pagination")}>
      <span>{total ? `${start + 1}–${start + count} / ${total}` : "0"}</span>
      <button
        aria-label={say("Trang trước", "Previous page")}
        disabled={start <= 0}
        onClick={() => change(Math.max(0, start - size))}
      >
        <ChevronLeft size={17} />
      </button>
      <button
        aria-label={say("Trang sau", "Next page")}
        disabled={start + count >= total}
        onClick={() => change(start + size)}
      >
        <ChevronRight size={17} />
      </button>
    </div>
  );
}
function renderedText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(renderedText).filter(Boolean).join(" · ");
  if (isValidElement<{ children?: ReactNode }>(node)) return renderedText(node.props.children);
  return "";
}
function compareRows(a: Row, b: Row, sort: GridSort) {
  const x = a[sort.key], y = b[sort.key];
  return (typeof x === "number" && typeof y === "number"
    ? x - y : display(x).localeCompare(display(y), "vi", { numeric: true })) * (sort.ascending ? 1 : -1);
}

export function RecordGrid<T extends Row>({
  records,
  columns,
  title,
  actions,
  toolbarStart,
  toolbarEnd,
  exportable = true,
  exportLabels = false,
  exportFilename = "graduation-records.csv",
  onRowsChange,
  onPageChange,
  stateKey,
  server,
  fixedPage = false,
  pdf,
}: {
  records: T[];
  columns: Column<T>[];
  title: string;
  actions?: (row: T) => ReactNode;
  /** Optional controls that share the table toolbar with search and export. */
  toolbarStart?: ReactNode;
  toolbarEnd?: ReactNode;
  exportable?: boolean;
  exportLabels?: boolean;
  exportFilename?: string;
  onRowsChange?: (rows: T[]) => void;
  onPageChange?: (rows: T[], offset: number) => void;
  stateKey?: string;
  server?: ServerGrid;
  /** The caller owns search and pagination. Sort and export apply to the loaded page. */
  fixedPage?: boolean;
  pdf?: false | {
    title?: string; filters?: ReportLabel[]; notes?: string[]; source?: string; total?: number; offset?: number; permission?: string;
    load?: (limit: number, signal: AbortSignal) => Promise<T[]>;
    loadSlice?: (offset: number, limit: number, signal: AbortSignal) => Promise<{ rows: T[]; total: number; keys?: string[] }>;
  };
}) {
  const { say, language } = useWords();
  const memory = useScreenMemory();
  const key = `grid:${stateKey || title}`;
  const [localSize, setLocalSize] = useSavedState(key + ":size", 20, rules.oneOf([10,20,50]), !server);
  const [localFilter, setLocalFilter] = useSavedState(key + ":search", "", rules.text(200), !server && memory?.tableSearch !== false),
    [localSort, setLocalSort] = useSavedState<GridSort | undefined>(key + ":sort", undefined,
      (v): v is GridSort | undefined => v === undefined || !!v && typeof v === "object" && columns.some(c => c.key === (v as {key: unknown}).key) && typeof (v as {ascending: unknown}).ascending === "boolean", !server),
    [localOffset, setLocalOffset] = useSavedState(key + ":offset", 0, rules.integer(0,1000000), !server),
    [error, setError] = useState<unknown>();
  const filter = fixedPage ? "" : server?.search ?? localFilter, sort = server ? server.sort : localSort;
  const size = server?.size ?? localSize, offset = server?.offset ?? localOffset;
  const setFilter = server?.setSearch ?? setLocalFilter, setSort = server?.setSort ?? setLocalSort;
  const setOffset = server?.setOffset ?? setLocalOffset, setSize = server?.setSize ?? setLocalSize;
  const remote = !!server;
  const filtered = useMemo(() => {
    if (remote) return records;
    const rows = records.filter((record) =>
      normalized(
        columns.map((column) => display(record[column.key])).join(" "),
      ).includes(normalized(filter)),
    );
    if (sort) rows.sort((a, b) => compareRows(a, b, sort));
    return rows;
  }, [records, columns, filter, sort, remote]);
  useEffect(() => { onRowsChange?.(filtered); }, [filtered, onRowsChange]);
  const pageStart = server ? offset : Math.min(
    offset,
    Math.max(0, Math.floor((filtered.length - 1) / size) * size),
  );
  const page = useMemo(() => server || fixedPage ? filtered : filtered.slice(pageStart, pageStart + size),
    [remote, fixedPage, filtered, pageStart, size]);
  useEffect(() => { onPageChange?.(page, pageStart); }, [onPageChange, page, pageStart]);
  const numericColumns = new Set(columns.filter(column => records.some(row => typeof row[column.key] === "number")).map(column => column.key));
  const workspace = usePdfWorkspace();
  const element = useRef<HTMLDivElement>(null);
  const pdfEnabled = !!workspace && pdf !== false && (exportable || !!pdf) && !server?.waiting;
  const pdfSettings = pdf || undefined;
  const makePdf = () => {
    const printable = columns.filter(column => column.pdf !== false && (column.pdf || !/^(?:id|.*_id|.*_sha256|.*_checksum)$/.test(column.key)));
    const format = (rows: T[]) => rows.map(row => printable.map(column => {
      const override = (column.pdf || undefined)?.value?.(row);
      if (override !== undefined) return override;
      const value = row[column.key];
      if (["disease_group", "disease_name"].includes(column.key))
        return pdfValue(value, column.key, language,
          typeof row.english_name === "string" && column.key === "disease_name" ? row.english_name : undefined,
          {
            icdCode: typeof row.icd_code === "string" ? row.icd_code : undefined,
            groupCode: row.report_group_code != null ? String(row.report_group_code)
              : row.disease_group_id != null ? String(row.disease_group_id)
              : row.group_id != null ? String(row.group_id) : undefined,
          });
      const rendered = column.render && typeof value !== "number" ? renderedText(column.render(row)) : "";
      return rendered ? pdfCategory(rendered, language) : pdfDisplayCell(value, column.key, language);
    }));
    const labels = printable.map(column => pdfLabel((column.pdf || undefined)?.label ?? column.label, language));
    const ordering = labels[printable.findIndex(column => column.key === sort?.key)];
    const filters = [
      ...pdfSettings?.filters ?? [],
      ...(filter ? [{ label: say("Tìm kiếm", "Search"), value: filter }] : []),
      ...(sort && ordering ? [{ label: say("Sắp xếp", "Sort"), value: ordering + (sort.ascending ? say(" tăng dần", " ascending") : say(" giảm dần", " descending")) }] : []),
    ].map(filter => pdfFilter(filter, language));
    const table: PdfTable = {
      title: pdfTitle(pdfSettings?.title ?? title, language), columns: labels, filters, notes: pdfSettings?.notes,
      source: pdfSettings?.source ?? workspacePdfSource(language, pdfSettings?.permission ?? workspace?.requirements[0]),
      numeric: printable.flatMap((column, index) => numericColumns.has(column.key) && !isPdfIdentifierKey(column.key) ? [index] : []),
      total: pdfSettings?.total ?? server?.total ?? filtered.length,
      offset: pdfSettings?.offset ?? (fixedPage ? undefined : pageStart), page: format(page),
      rows: pdfSettings?.load ? async (limit, signal) => {
        const count = sort ? pdfSettings.total ?? limit : limit;
        if (count > PDF_MAX_ROWS) throw new Error(say("Bảng quá lớn để sắp xếp toàn bộ. Hãy xuất trang hiện tại.", "The table is too large to sort in full. Export the current page."));
        const loaded = await pdfSettings.load!(count, signal);
        if (loaded.length !== count) return [];
        if (sort) loaded.sort((a, b) => compareRows(a, b, sort));
        return format(loaded.slice(0, limit));
      }
        : server?.pdfRows ? async (limit, signal) => format(await server.pdfRows!(limit, signal) as T[])
        : !server && !fixedPage ? async limit => format(filtered.slice(0, limit)) : undefined,
      slice: pdfSettings?.loadSlice && !sort ? async (startOffset, limit, signal) => {
        const loaded = await pdfSettings.loadSlice!(startOffset, limit, signal);
        return { rows: format(loaded.rows), total: loaded.total, keys: loaded.keys };
      }
        : server?.pdfSlice ? async (startOffset, limit, signal) => {
          const loaded = await server.pdfSlice!(startOffset, limit, signal);
          return { rows: format(loaded.rows as T[]), total: loaded.total, keys: loaded.keys };
        }
        : !server && !fixedPage ? async (startOffset, limit) => ({
          rows: format(filtered.slice(startOffset, startOffset + limit)),
          total: filtered.length,
        }) : undefined,
    };
    return { report: { title: table.title, language, kind: "table" as const, defaultScope: (table.total ?? 0) > table.page.length ? "page" as const : "all" as const, source: table.source, filters, tables: [table] }, requirements: pdfSettings?.permission ? [pdfSettings.permission] : undefined,
      identity: [JSON.stringify(records.map(row => printable.map(column => row[column.key]))),
        filter, sort?.key, sort?.ascending, pageStart, size, table.total, server?.pdfScope, JSON.stringify(filters), language] };
  };
  usePdfSource(element, makePdf, pdfEnabled);
  return (
    <div className="mc-records" ref={element}>
      <div className="mc-record-tools">
        {!fixedPage && <label>
          <Search size={16} />
          <input
            aria-label={`${say("Tìm trong", "Search")} ${title}`}
            value={filter}
            maxLength={200}
            onChange={(e) => {
              setFilter(e.target.value);
              if (!server) setOffset(0);
            }}
            placeholder={say("Tìm kiếm…", "Search…")}
          />
        </label>}
        {toolbarStart}
        {(exportable || pdfEnabled || toolbarEnd) && (
          <div className="mc-record-actions">
            {exportable && (
              <button
                disabled={server ? !server.total || server.waiting || server.exporting : !filtered.length}
                onClick={async () => {
                  try {
                    const rows = server ? await server.exportRows() : filtered;
                    if (!rows?.length) return;
                    saveDownload(
                      csvContent(
                        rows,
                        columns.map((c) => c.key),
                        exportLabels ? columns.map((c) => c.label) : undefined,
                      ),
                      exportFilename,
                      "text/csv;charset=utf-8",
                    );
                    setError(undefined);
                  } catch (failure) {
                    setError(failure);
                  }
                }}
              >
                <Download size={16} />
                {server?.exporting ? say("Đang xuất…", "Exporting…") : "CSV"}
              </button>
            )}
            {pdfEnabled && <PdfExportButton capture={makePdf} filename={exportFilename.replace(/\.csv$/i, "")} />}
            {toolbarEnd}
          </div>
        )}
      </div>
      <Failure error={error} />
      {server?.scopeCount !== undefined && <p className="mc-record-result-count" role="status">
        {say(`${server.total} kết quả · ${server.scopeCount} trong phạm vi`, `${server.total} ${server.total === 1 ? "match" : "matches"} · ${server.scopeCount} in scope`)}</p>}
      {server?.status ?? (!page.length ? (
        <Empty />
      ) : (
        <div className="mc-table-scroll">
          <table>
            <caption className="mc-sr">{title}</caption>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th
                    key={column.key}
                    data-numeric={numericColumns.has(column.key) || undefined}
                    scope="col"
                    aria-sort={
                      sort?.key === column.key
                        ? sort.ascending
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      onClick={() =>
                        setSort({
                          key: column.key,
                          ascending:
                            sort?.key !== column.key || !sort.ascending,
                        })
                      }
                    >
                      {column.label}
                      {sort?.key === column.key
                        ? sort.ascending ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />
                        : <ArrowUpDown size={13} aria-hidden="true" />}
                    </button>
                  </th>
                ))}
                {actions && <th scope="col">{say("Thao tác", "Actions")}</th>}
              </tr>
            </thead>
            <tbody>
              {page.map((record, i) => (
                <tr key={String(record.id ?? record.disease_group_id ?? i)}>
                  {columns.map((column) => (
                    <td key={column.key} data-numeric={numericColumns.has(column.key) || undefined}>
                      {column.render
                        ? column.render(record)
                        : displayCell(record[column.key], column.key, language)}
                    </td>
                  ))}
                  {actions && (
                    <td>
                      <div className="mc-row-actions">{actions(record)}</div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {!fixedPage && <div className="mc-pagination">
      <label className="mc-page-size"><span>{say("Số dòng", "Rows per page")}</span>
        <select aria-label={`${title} · ${say("Số dòng mỗi trang", "Rows per page")}`} value={size} onChange={(event) => { setSize(Number(event.target.value)); if (!server) setOffset(0); }}>
          {(server ? [20, 50, 100] : [10, 20, 50]).map((count) => <option key={count} value={count}>{count}</option>)}
        </select>
      </label>
      <Pager
        label={`${title} · ${say("Phân trang", "Pagination")}`}
        size={size}
        start={pageStart}
        count={page.length}
        total={server?.total ?? filtered.length}
        change={setOffset}
      />
      </div>}
    </div>
  );
}
