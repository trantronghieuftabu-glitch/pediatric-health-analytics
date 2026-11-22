import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Download, Search, ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import { display, normalized, type Row } from "../network/client";
import { useWords } from "../state/locale";
import { Empty, Failure } from "./Elements";
import { useSavedState, useScreenMemory, stateRules as rules } from "../state/screenState";
import "./record-grid.css";
export interface Column<T> {
  key: keyof T & string;
  label: string;
  render?: (row: T) => ReactNode;
}
export function displayCell(value: unknown, key: string, language: "vi" | "en") {
  const identifier = /(^|_)(id|code|version|rank|year|month)$/.test(key) || key.endsWith("month_age");
  return typeof value === "number" && !identifier ? value.toLocaleString(language === "vi" ? "vi-VN" : "en", { maximumFractionDigits: 12 }) : display(value);
}
export function csvContent(rows: Row[], keys: string[], labels?: string[]) {
  const cell = (v: unknown) => {
    let value = v == null ? "" : display(v);
    if (/^[\s]*[=+@-]/.test(value)) value = "'" + value;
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
export function RecordGrid<T extends Row>({
  records,
  columns,
  title,
  actions,
  exportable = true,
  exportLabels = false,
  exportFilename = "graduation-records.csv",
  onRowsChange,
  stateKey,
}: {
  records: T[];
  columns: Column<T>[];
  title: string;
  actions?: (row: T) => ReactNode;
  exportable?: boolean;
  exportLabels?: boolean;
  exportFilename?: string;
  onRowsChange?: (rows: T[]) => void;
  stateKey?: string;
}) {
  const { say, language } = useWords();
  const memory = useScreenMemory();
  const key = `grid:${stateKey || title}`;
  const [size, setSize] = useSavedState(key + ":size", 20, rules.oneOf([10,20,50]));
  const [filter, setFilter] = useSavedState(key + ":search", "", rules.text(200), memory?.tableSearch !== false),
    [sort, setSort] = useSavedState<{ key: string; ascending: boolean } | undefined>(key + ":sort", undefined,
      (v): v is { key: string; ascending: boolean } | undefined => v === undefined || !!v && typeof v === "object" && columns.some(c => c.key === (v as {key: unknown}).key) && typeof (v as {ascending: unknown}).ascending === "boolean"),
    [offset, setOffset] = useSavedState(key + ":offset", 0, rules.integer(0,1000000)),
    [error, setError] = useState<unknown>();
  const filtered = useMemo(() => {
    const rows = records.filter((record) =>
      normalized(
        columns.map((column) => display(record[column.key])).join(" "),
      ).includes(normalized(filter)),
    );
    if (sort)
      rows.sort((a, b) => {
        const x = a[sort.key],
          y = b[sort.key];
        return (
          (typeof x === "number" && typeof y === "number"
            ? x - y
            : display(x).localeCompare(display(y), "vi", { numeric: true })) *
          (sort.ascending ? 1 : -1)
        );
      });
    return rows;
  }, [records, columns, filter, sort]);
  useEffect(() => { onRowsChange?.(filtered); }, [filtered, onRowsChange]);
  const pageStart = Math.min(
    offset,
    Math.max(0, Math.floor((filtered.length - 1) / size) * size),
  );
  const page = filtered.slice(pageStart, pageStart + size);
  const numericColumns = new Set(columns.filter(column => records.some(row => typeof row[column.key] === "number")).map(column => column.key));
  return (
    <div className="mc-records">
      <div className="mc-record-tools">
        <label>
          <Search size={16} />
          <input
            aria-label={`${say("Tìm trong", "Search")} ${title}`}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setOffset(0);
            }}
            placeholder={say("Tìm kiếm…", "Search…")}
          />
        </label>
        {exportable && (
          <button
            disabled={!filtered.length}
            onClick={() => {
              try {
                saveDownload(
                  csvContent(
                    filtered,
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
            CSV
          </button>
        )}
      </div>
      <Failure error={error} />
      {!page.length ? (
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
      )}
      <div className="mc-pagination">
      <label className="mc-page-size"><span>{say("Số dòng", "Rows per page")}</span>
        <select aria-label={`${title} · ${say("Số dòng mỗi trang", "Rows per page")}`} value={size} onChange={(event) => { setSize(Number(event.target.value)); setOffset(0); }}>
          {[10, 20, 50].map((count) => <option key={count} value={count}>{count}</option>)}
        </select>
      </label>
      <Pager
        label={`${title} · ${say("Phân trang", "Pagination")}`}
        size={size}
        start={pageStart}
        count={page.length}
        total={filtered.length}
        change={setOffset}
      />
      </div>
    </div>
  );
}
