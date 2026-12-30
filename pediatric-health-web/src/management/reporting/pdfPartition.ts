import { PDF_MAX_CELLS, PDF_MAX_ROWS, type PdfOptions, type PdfReport, type PdfScopeChoice, type PdfTable } from "./pdfTypes";

export type PdfTableSlicePlan = {
  tableIndex: number;
  table: PdfTable;
  scope: PdfScopeChoice;
  /** Zero-based start row in the full matching table (or current page when scope === "page"). */
  offset: number;
  count: number;
  total: number;
  cells: number;
};

export type PdfPartPlan = {
  /** 1-based part number. */
  partNumber: number;
  /** 1-based global row start across exported tables in this part (0 when part has 0 rows). */
  rowStart: number;
  /** 1-based global row end across exported tables in this part (0 when part has 0 rows). */
  rowEnd: number;
  rows: number;
  cells: number;
  slices: PdfTableSlicePlan[];
};

export type PdfExportPlan = {
  parts: PdfPartPlan[];
  totalExportRows: number;
  totalExportCells: number;
  totalMatchingRows: number;
  maxRowsPerPart: number;
  firstRowLimit: number;
  widestColumns: number;
  cellConstrained: boolean;
  canSplit: boolean;
  exceedsSingleFile: boolean;
  impossibleRow: boolean;
};

export function tableSupportsSlice(table: PdfTable): boolean {
  return Boolean(table.slice || (!table.rows && table.page.length >= (table.total ?? table.page.length)));
}

export function maxRowsForColumns(columns: number): number {
  if (columns <= 0) return PDF_MAX_ROWS;
  return Math.min(PDF_MAX_ROWS, Math.floor(PDF_MAX_CELLS / columns));
}

/**
 * Computes the largest per-table row count N (1..PDF_MAX_ROWS) that fits
 * all selected tables into a single PDF under both PDF_MAX_ROWS and PDF_MAX_CELLS.
 */
export function maxFirstRowsPerTable(tables: PdfTable[]): number {
  if (!tables.length) return PDF_MAX_ROWS;
  let low = 0;
  let high = PDF_MAX_ROWS;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    let rows = 0;
    let cells = 0;
    for (const table of tables) {
      const total = table.total ?? table.page.length;
      const take = table.rows || table.slice ? Math.min(mid, total) : table.page.length;
      rows += take;
      cells += take * table.columns.length;
    }
    if (rows <= PDF_MAX_ROWS && cells <= PDF_MAX_CELLS) low = mid;
    else high = mid - 1;
  }
  return low;
}

export function planPdfExport(report: PdfReport, options: PdfOptions): PdfExportPlan {
  const tables = options.includeTable ? report.tables ?? [] : [];
  const totalMatchingRows = tables.reduce((sum, table) => sum + (table.total ?? table.page.length), 0);
  const widestColumns = tables.reduce((max, table) => Math.max(max, table.columns.length), 0);
  const maxRowsPerPart = widestColumns > 0 ? maxRowsForColumns(widestColumns) : PDF_MAX_ROWS;
  const firstRowLimit = Math.max(1, maxFirstRowsPerTable(tables));
  const cellConstrained = widestColumns > 0 && Math.floor(PDF_MAX_CELLS / widestColumns) < PDF_MAX_ROWS;

  if (!tables.length) {
    return {
      parts: [{ partNumber: 1, rowStart: 0, rowEnd: 0, rows: 0, cells: 0, slices: [] }],
      totalExportRows: 0,
      totalExportCells: 0,
      totalMatchingRows: 0,
      maxRowsPerPart,
      firstRowLimit,
      widestColumns,
      cellConstrained,
      canSplit: true,
      exceedsSingleFile: false,
      impossibleRow: false,
    };
  }

  const effectiveFirst = Math.max(1, Math.min(options.first, firstRowLimit));
  const targets = tables.map((table, tableIndex) => {
    const total = table.total ?? table.page.length;
    const canFetch = Boolean(table.slice || table.rows);
    const scope: PdfScopeChoice = !canFetch ? "page" : options.scope;
    const count = scope === "all" ? total : scope === "first" ? Math.min(effectiveFirst, total) : table.page.length;
    const offset = scope === "page" ? table.offset ?? 0 : 0;
    const cols = table.columns.length;
    return { tableIndex, table, scope, total, count, offset, cols, cells: count * cols };
  });

  const totalExportRows = targets.reduce((sum, item) => sum + item.count, 0);
  const totalExportCells = targets.reduce((sum, item) => sum + item.cells, 0);
  const exceedsSingleFile = totalExportRows > PDF_MAX_ROWS || totalExportCells > PDF_MAX_CELLS;
  const impossibleRow = targets.some(item => item.count > 0 && item.cols > PDF_MAX_CELLS);
  const canSplit = options.scope === "all" && !impossibleRow && targets.every(item =>
    item.count === 0 || item.scope === "page" || tableSupportsSlice(item.table));

  if (!exceedsSingleFile || !canSplit) {
    return {
      parts: [{
        partNumber: 1,
        rowStart: totalExportRows > 0 ? 1 : 0,
        rowEnd: totalExportRows,
        rows: totalExportRows,
        cells: totalExportCells,
        slices: targets.map(({ tableIndex, table, scope, offset, count, total, cells }) => ({
          tableIndex, table, scope, offset, count, total, cells,
        })),
      }],
      totalExportRows,
      totalExportCells,
      totalMatchingRows,
      maxRowsPerPart,
      firstRowLimit,
      widestColumns,
      cellConstrained,
      canSplit,
      exceedsSingleFile,
      impossibleRow,
    };
  }

  const parts: PdfPartPlan[] = [];
  let slices: PdfTableSlicePlan[] = [];
  let usedRows = 0;
  let usedCells = 0;
  let globalCursor = 0;

  const flush = () => {
    if (!slices.length) return;
    const partRows = usedRows;
    const rowStart = partRows > 0 ? globalCursor + 1 : 0;
    const rowEnd = partRows > 0 ? globalCursor + partRows : 0;
    parts.push({
      partNumber: parts.length + 1,
      rowStart,
      rowEnd,
      rows: partRows,
      cells: usedCells,
      slices,
    });
    globalCursor += partRows;
    slices = [];
    usedRows = 0;
    usedCells = 0;
  };

  for (const target of targets) {
    if (target.count === 0) {
      slices.push({
        tableIndex: target.tableIndex,
        table: target.table,
        scope: target.scope,
        offset: target.offset,
        count: 0,
        total: target.total,
        cells: 0,
      });
      continue;
    }
    let taken = 0;
    while (taken < target.count) {
      const remRows = PDF_MAX_ROWS - usedRows;
      const remCells = PDF_MAX_CELLS - usedCells;
      const fitByCells = target.cols > 0 ? Math.floor(remCells / target.cols) : remRows;
      const fit = Math.min(remRows, fitByCells);
      if (fit <= 0) {
        flush();
        continue;
      }
      const take = Math.min(target.count - taken, fit);
      const takeCells = take * target.cols;
      slices.push({
        tableIndex: target.tableIndex,
        table: target.table,
        scope: target.scope,
        offset: target.offset + taken,
        count: take,
        total: target.total,
        cells: takeCells,
      });
      usedRows += take;
      usedCells += takeCells;
      taken += take;
    }
  }
  flush();

  return {
    parts,
    totalExportRows,
    totalExportCells,
    totalMatchingRows,
    maxRowsPerPart,
    firstRowLimit,
    widestColumns,
    cellConstrained,
    canSplit,
    exceedsSingleFile,
    impossibleRow,
  };
}

export function pdfPartFilename(baseFilename: string, partNumber: number, totalParts: number): string {
  const clean = baseFilename.replace(/\.(?:pdf|zip)$/i, "");
  if (totalParts <= 1) return `${clean}.pdf`;
  const width = Math.max(2, String(totalParts).length);
  const current = String(partNumber).padStart(width, "0");
  const total = String(totalParts).padStart(width, "0");
  return `${clean}-part-${current}-of-${total}.pdf`;
}
