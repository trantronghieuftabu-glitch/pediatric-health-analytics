import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsPDF } from "jspdf";
import { PdfExportButton, PdfWorkspace } from "../reporting/PdfExport";
import { exportPdfPackage, renderPdf, renderPdfPart } from "../reporting/pdfDocument";
import { maxFirstRowsPerTable, pdfPartFilename, planPdfExport } from "../reporting/pdfPartition";
import { buildZipBytes, crc32 } from "../reporting/zipArchive";
import * as chartExport from "../reporting/chartExport";
import { gateway } from "../network/client";
import type { Operator } from "../security/authority";
import { PDF_MAX_CELLS, PDF_MAX_ROWS, type PdfOptions, type PdfReport, type PdfTable } from "../reporting/pdfTypes";
import { ExploreData } from "../analytics/ExploreData";
import { backend, mount, prepareDom, response } from "./backendScenario";

const { readFileSync } = await vi.importActual<{ readFileSync: (path: string) => Uint8Array }>("node:fs");
function localFontFetch(url: string) {
  const name = url.split("/").at(-1)!;
  const bytes = new Uint8Array(readFileSync(`public/assets/fonts/be-vietnam-pro/${name}`));
  return Promise.resolve({
    ok: true,
    blob: async () => new Blob([bytes], { type: "font/ttf" }),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as Response);
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** Independently parses a PKZIP archive and verifies signatures, central directory, and CRC-32. */
function parseZip(bytes: Uint8Array): { name: string; data: Uint8Array }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  // Locate End of Central Directory record
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  expect(eocdOffset).toBeGreaterThanOrEqual(0);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  const entries: { name: string; data: Uint8Array }[] = [];
  let cursor = centralOffset;
  for (let i = 0; i < totalEntries; i++) {
    expect(view.getUint32(cursor, true)).toBe(0x02014b50);
    const method = view.getUint16(cursor + 10, true);
    expect(method).toBe(0);
    const expectedCrc = view.getUint32(cursor + 16, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    expect(compSize).toBe(uncompSize);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    expect(view.getUint32(localOffset, true)).toBe(0x04034b50);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = bytes.subarray(dataStart, dataStart + uncompSize);
    expect(crc32(data)).toBe(expectedCrc);
    entries.push({ name, data });
  }
  return entries;
}

function makeTable(title: string, total: number, cols: number, calls?: { offset: number; limit: number }[]): PdfTable {
  const columns = Array.from({ length: cols }, (_, i) => i === 0 ? "Nhóm bệnh" : `Cột ${i + 1}`);
  const rowAt = (index: number) => Array.from({ length: cols }, (_, c) => c === 0 ? `Bệnh ${index + 1}` : String(index + c));
  const page = Array.from({ length: Math.min(20, total) }, (_, i) => rowAt(i));
  return {
    title,
    columns,
    numeric: cols > 1 ? [cols - 1] : [],
    total,
    page,
    rows: async limit => Array.from({ length: Math.min(limit, total) }, (_, i) => rowAt(i)),
    slice: async (offset, limit) => {
      calls?.push({ offset, limit });
      const end = Math.min(total, offset + limit);
      const rows = Array.from({ length: Math.max(0, end - offset) }, (_, i) => rowAt(offset + i));
      const keys = Array.from({ length: rows.length }, (_, i) => `${title}:${offset + i}`);
      return { rows, total, keys };
    },
  };
}

const operator: Operator = {
  id: 7, username: "qa-operator", full_name: "QA Operator", role: "admin", is_active: true,
  permissions: ["feature.reports", "feature.age_analysis", "feature.disease_analytics", "feature.dashboard"],
};
const baseOptions: PdfOptions = {
  landscape: false, scope: "all", first: 100, includeSummary: true, includeTable: true,
  includeFigures: false, institution: "", signature: false,
};

const originalShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
function nativeDialog() {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true,
    value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true,
    value: function (this: HTMLDialogElement) { this.open = false; } });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const [name, descriptor] of [["showModal", originalShow], ["close", originalClose]] as const) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  }
});

describe("PDF partitioning planner and ZIP archive", () => {
  it("handles below limit, exact row limit, exact cell limit, over row limit, over cell limit, and multi-table splits", () => {
    // Below limit: 500 rows x 3 cols = 1,500 cells -> 1 part
    const below = planPdfExport({ title: "Below", language: "vi", tables: [makeTable("T", 500, 3)] }, baseOptions);
    expect(below.exceedsSingleFile).toBe(false);
    expect(below.parts).toHaveLength(1);
    expect(below.parts[0]).toMatchObject({ partNumber: 1, rowStart: 1, rowEnd: 500, rows: 500, cells: 1500 });

    // Exact row limit: 1,000 rows x 3 cols = 3,000 cells -> 1 part
    const exactRows = planPdfExport({ title: "Exact rows", language: "vi", tables: [makeTable("T", PDF_MAX_ROWS, 3)] }, baseOptions);
    expect(exactRows.exceedsSingleFile).toBe(false);
    expect(exactRows.parts).toHaveLength(1);
    expect(exactRows.parts[0]).toMatchObject({ rows: 1000, cells: 3000 });

    // Exact cell limit: 800 rows x 15 cols = 12,000 cells -> 1 part
    const exactCells = planPdfExport({ title: "Exact cells", language: "vi", tables: [makeTable("T", 800, 15)] }, baseOptions);
    expect(exactCells.exceedsSingleFile).toBe(false);
    expect(exactCells.parts).toHaveLength(1);
    expect(exactCells.parts[0]).toMatchObject({ rows: 800, cells: PDF_MAX_CELLS });
    expect(exactCells.maxRowsPerPart).toBe(800);
    expect(exactCells.cellConstrained).toBe(true);

    // Over row limit: 2,350 rows x 3 cols -> 3 parts (1000 + 1000 + 350)
    const overRows = planPdfExport({ title: "Over rows", language: "vi", tables: [makeTable("T", 2350, 3)] }, baseOptions);
    expect(overRows.exceedsSingleFile).toBe(true);
    expect(overRows.parts.map(p => [p.partNumber, p.rowStart, p.rowEnd, p.rows, p.cells])).toEqual([
      [1, 1, 1000, 1000, 3000],
      [2, 1001, 2000, 1000, 3000],
      [3, 2001, 2350, 350, 1050],
    ]);
    expect(overRows.parts.flatMap(p => p.slices).map(s => [s.offset, s.count])).toEqual([
      [0, 1000], [1000, 1000], [2000, 350],
    ]);

    // Over cell limit while under row limit: 1,000 rows x 15 cols = 15,000 cells -> 2 parts (800 + 200)
    const overCells = planPdfExport({ title: "Over cells", language: "en", tables: [makeTable("Wide", 1000, 15)] }, baseOptions);
    expect(overCells.exceedsSingleFile).toBe(true);
    expect(overCells.parts.map(p => [p.rowStart, p.rowEnd, p.rows, p.cells])).toEqual([
      [1, 800, 800, 12000],
      [801, 1000, 200, 3000],
    ]);
    expect(overCells.parts.every(p => p.rows <= PDF_MAX_ROWS && p.cells <= PDF_MAX_CELLS)).toBe(true);
    expect(maxFirstRowsPerTable([makeTable("Wide", 1000, 15)])).toBe(800);

    // Multi-table over row limit: Table A (650 x 5) + Table B (600 x 10) -> 2 parts with exact contiguous slices
    const multiRow = planPdfExport({
      title: "Multi row", language: "vi",
      tables: [makeTable("Bảng A", 650, 5), makeTable("Bảng B", 600, 10)],
    }, baseOptions);
    expect(multiRow.parts).toHaveLength(2);
    expect(multiRow.parts[0].slices.map(s => [s.tableIndex, s.offset, s.count])).toEqual([[0, 0, 650], [1, 0, 350]]);
    expect(multiRow.parts[1].slices.map(s => [s.tableIndex, s.offset, s.count])).toEqual([[1, 350, 250]]);
    expect(multiRow.parts.every(p => p.rows <= PDF_MAX_ROWS && p.cells <= PDF_MAX_CELLS)).toBe(true);

    // Multi-table over cell limit (under row limit): Table A (400 x 15) + Table B (500 x 15) = 900 rows, 13,500 cells -> 2 parts
    const multiCell = planPdfExport({
      title: "Multi cell", language: "en",
      tables: [makeTable("Table A", 400, 15), makeTable("Table B", 500, 15)],
    }, baseOptions);
    expect(multiCell.parts).toHaveLength(2);
    expect(multiCell.parts[0].slices.map(s => [s.tableIndex, s.offset, s.count])).toEqual([[0, 0, 400], [1, 0, 400]]);
    expect(multiCell.parts[0].cells).toBe(12000);
    expect(multiCell.parts[1].slices.map(s => [s.tableIndex, s.offset, s.count])).toEqual([[1, 400, 100]]);
    expect(multiCell.parts[1].cells).toBe(1500);

    // Part filenames sort cleanly in natural order
    expect(pdfPartFilename("graduation-report-age.pdf", 1, 3)).toBe("graduation-report-age-part-01-of-03.pdf");
    expect(pdfPartFilename("graduation-report-age", 10, 12)).toBe("graduation-report-age-part-10-of-12.pdf");
  });

  it("packages entries into a valid standard PKZIP archive with verified CRC-32 checksums", () => {
    const a = new TextEncoder().encode("%PDF-1.4\npart-one-content\n%%EOF");
    const b = new TextEncoder().encode("%PDF-1.4\npart-two-content-longer\n%%EOF");
    const zip = buildZipBytes([
      { name: "report-part-01-of-02.pdf", bytes: a },
      { name: "report-part-02-of-02.pdf", bytes: b },
    ]);
    const parsed = parseZip(zip);
    expect(parsed.map(e => e.name)).toEqual(["report-part-01-of-02.pdf", "report-part-02-of-02.pdf"]);
    expect(Array.from(parsed[0].data)).toEqual(Array.from(a));
    expect(Array.from(parsed[1].data)).toEqual(Array.from(b));
  });
});

describe("Sequential multi-part PDF generation, ZIP export, and consistency checks", () => {
  it("exports a single PDF when at exact limit and a multi-part ZIP sequentially when exceeding row or cell limits", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => localFontFetch(url)));

    // 1. Exact row limit -> 1 PDF (not ZIP)
    const exactCalls: { offset: number; limit: number }[] = [];
    const exactResult = await exportPdfPackage(
      { title: "Đúng giới hạn", language: "vi", tables: [makeTable("Bảng", 1000, 2, exactCalls)] },
      baseOptions, "exact-report", new AbortController().signal,
    );
    expect(exactResult.kind).toBe("pdf");
    expect(exactResult.filename).toBe("exact-report.pdf");
    expect(exactResult.parts).toBe(1);
    expect(exactCalls).toEqual([{ offset: 0, limit: 1000 }]);
    const exactHeader = new TextDecoder().decode((await readBlobBytes(exactResult.blob)).subarray(0, 5));
    expect(exactHeader).toBe("%PDF-");

    // 2. Exceeding cell limit (15 cols x 950 rows = 14,250 cells) -> 2 parts sequentially (800 + 150) in a valid ZIP
    const cellCalls: { offset: number; limit: number }[] = [];
    const progressEvents: string[] = [];
    const cellReport: PdfReport = {
      title: "Wide table", language: "en",
      metrics: [{ label: "Total encounters", value: "95,000" }],
      tables: [makeTable("Wide data", 950, 15, cellCalls)],
    };
    const cellResult = await exportPdfPackage(
      cellReport, { ...baseOptions, landscape: true }, "wide-report", new AbortController().signal,
      {
        onProgress: p => progressEvents.push(`${p.stage}:${p.partNumber}/${p.totalParts}:${p.rowStart}-${p.rowEnd}`),
      },
    );
    expect(cellResult.kind).toBe("zip");
    expect(cellResult.filename).toBe("wide-report.zip");
    expect(cellResult.parts).toBe(2);
    expect(cellCalls).toEqual([{ offset: 0, limit: 800 }, { offset: 800, limit: 150 }]);
    expect(progressEvents).toEqual([
      "part:1/2:1-800",
      "part:2/2:801-950",
      "packaging:2/2:1-950",
    ]);
    const zipEntries = parseZip(await readBlobBytes(cellResult.blob));
    expect(zipEntries.map(e => e.name)).toEqual(["wide-report-part-01-of-02.pdf", "wide-report-part-02-of-02.pdf"]);
    for (const entry of zipEntries) {
      expect(new TextDecoder().decode(entry.data.subarray(0, 5))).toBe("%PDF-");
      expect(entry.data.byteLength).toBeGreaterThan(2000);
    }

    // 3. Multi-table report (Table A 650 rows + Table B 550 rows = 1,200 rows) -> 2-part ZIP with zero gaps/duplicates
    const callsA: { offset: number; limit: number }[] = [];
    const callsB: { offset: number; limit: number }[] = [];
    const multiResult = await exportPdfPackage(
      {
        title: "Nhiều bảng", language: "vi",
        metrics: [{ label: "Tổng lượt", value: "120.000" }],
        tables: [makeTable("Bảng A", 650, 3, callsA), makeTable("Bảng B", 550, 3, callsB)],
      },
      baseOptions, "multi-report", new AbortController().signal,
    );
    expect(multiResult.kind).toBe("zip");
    expect(multiResult.parts).toBe(2);
    expect(callsA).toEqual([{ offset: 0, limit: 650 }]);
    expect(callsB).toEqual([{ offset: 0, limit: 350 }, { offset: 350, limit: 200 }]);
    const multiEntries = parseZip(await readBlobBytes(multiResult.blob));
    expect(multiEntries).toHaveLength(2);
  }, 20000);

  it("aborts export without creating a ZIP when source total changes or duplicate row keys appear mid-export", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => localFontFetch(url)));

    // Case A: live total drifts between Part 1 and Part 2
    const driftedTable: PdfTable = {
      ...makeTable("Bảng biến động", 1200, 3),
      slice: async (offset, limit) => {
        const rows = Array.from({ length: limit }, (_, i) => [`Nhóm ${offset + i + 1}`, "10", "5"]);
        return { rows, total: offset === 0 ? 1200 : 1201, keys: rows.map((_, i) => `k-${offset + i}`) };
      },
    };
    await expect(exportPdfPackage(
      { title: "Biến động tổng", language: "vi", tables: [driftedTable] },
      baseOptions, "drift", new AbortController().signal,
    )).rejects.toThrow(/Dữ liệu nguồn đã thay đổi.*phần 2\/2/);

    // Case B: row shifts across page boundary causing duplicate entity key in Part 2 while total stays 1200
    const shiftedTable: PdfTable = {
      ...makeTable("Shifted", 1200, 3),
      slice: async (offset, limit) => {
        const rows = Array.from({ length: limit }, (_, i) => [`Group ${offset + i + 1}`, "10", "5"]);
        const keys = rows.map((_, i) => offset === 0 ? `id-${i}` : `id-${i === 0 ? 999 : offset + i}`);
        return { rows, total: 1200, keys };
      },
    };
    await expect(exportPdfPackage(
      { title: "Shifted report", language: "en", tables: [shiftedTable] },
      baseOptions, "shifted", new AbortController().signal,
    )).rejects.toThrow(/Source data changed during export.*part 2 of 2/);
  }, 15000);

  it("renders part 1 preview cleanly without loading subsequent parts and prints part metadata and full-vs-part summary distinction", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => localFontFetch(url)));
    const printedByPart: string[][] = [];
    let currentLines: string[] = [];
    const hook: [string, (this: jsPDF) => void] = ["initialized", function (this: jsPDF) {
      const orig = this.text.bind(this);
      this.text = ((text: string | string[], ...rest: unknown[]) => {
        currentLines.push(Array.isArray(text) ? text.join(" ") : String(text));
        return (orig as (...args: unknown[]) => jsPDF)(text, ...rest);
      }) as typeof this.text;
    }];
    jsPDF.API.events.push(hook);

    try {
      const calls: { offset: number; limit: number }[] = [];
      const report: PdfReport = {
        title: "Lượt khám theo tháng tuổi", language: "vi",
        metrics: [{ label: "Tổng lượt trong kết quả", value: "50.000" }],
        tables: [makeTable("Bảng số liệu", 1250, 3, calls)],
      };
      const previewBlob = await renderPdfPart(report, baseOptions, 0, new AbortController().signal);
      expect(calls).toEqual([{ offset: 0, limit: 1000 }]);
      expect(new TextDecoder().decode((await readBlobBytes(previewBlob)).subarray(0, 5))).toBe("%PDF-");

      calls.length = 0;
      const pkg = await exportPdfPackage(report, baseOptions, "age-meta", new AbortController().signal, {
        beforePart: () => { currentLines = []; },
        afterPart: () => { printedByPart.push([...currentLines]); },
      });
      expect(pkg.kind).toBe("zip");
      expect(printedByPart).toHaveLength(2);
      const part1Text = printedByPart[0].join("\n");
      const part2Text = printedByPart[1].join("\n");
      expect(part1Text).toContain("Phần 1/2");
      expect(part1Text).toContain("Dòng 1–1.000 / 1.250 dòng phù hợp");
      expect(part1Text).toContain("Chỉ số tổng hợp (toàn bộ dữ liệu phù hợp)");
      expect(part1Text).toContain("toàn bộ 1.250 dòng phù hợp");
      expect(part1Text).toContain("1.000 / 1.250 dòng (dòng 1–1.000 · Phần 1/2)");

      expect(part2Text).toContain("Phần 2/2");
      expect(part2Text).toContain("Dòng 1.001–1.250 / 1.250 dòng phù hợp");
      expect(part2Text).toContain("Chỉ số tổng hợp (toàn bộ dữ liệu phù hợp)");
      expect(part2Text).toContain("250 / 1.250 dòng (dòng 1.001–1.250 · Phần 2/2)");
    } finally {
      const idx = jsPDF.API.events.indexOf(hook);
      if (idx >= 0) jsPDF.API.events.splice(idx, 1);
    }
  }, 15000);
});

describe("PDF export dialog UX: renamed label, part-1 preview, progress, cancel, age-months, and ExploreData pagination", () => {
  it("renames Limit rows to Select first rows, previews part 1 with explicit caption, and supports cancel during multi-part export", async () => {
    nativeDialog();
    vi.stubGlobal("fetch", vi.fn((url: string) => localFontFetch(url)));
    vi.spyOn(gateway, "send").mockResolvedValue(operator as never);
    const downloadSpy = vi.spyOn(chartExport, "downloadBlob").mockImplementation(() => undefined);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:part-1-preview");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

    let releasePart2!: () => void;
    let part2Aborted = false;
    const calls: { offset: number; limit: number }[] = [];
    const table: PdfTable = {
      ...makeTable("Bảng rộng", 1200, 15),
      slice: async (offset, limit, signal) => {
        calls.push({ offset, limit });
        if (offset > 0) {
          await new Promise<void>((resolve, reject) => {
            releasePart2 = resolve;
            signal.addEventListener("abort", () => {
              part2Aborted = true;
              reject(new DOMException("Aborted", "AbortError"));
            }, { once: true });
          });
        }
        const rows = Array.from({ length: limit }, (_, i) => Array.from({ length: 15 }, (_, c) => `${offset + i}-${c}`));
        return { rows, total: 1200, keys: rows.map((_, i) => `row-${offset + i}`) };
      },
    };
    const report: PdfReport = {
      title: "Báo biểu lớn", language: "vi", kind: "summary", defaultScope: "all",
      metrics: [{ label: "Tổng lượt", value: "99.000" }],
      tables: [table],
    };

    render(<PdfWorkspace title="Báo cáo" language="vi" permission="feature.reports" operator={operator}>
      <PdfExportButton label="Mở PDF" filename="large-wide" capture={() => ({ identity: ["v1"], report })} />
    </PdfWorkspace>);

    fireEvent.click(screen.getByRole("button", { name: "Mở PDF" }));
    const dialog = await screen.findByRole("dialog");

    // Scope dropdown has renamed option "Chọn số dòng đầu tiên"
    const scopeSelect = within(dialog).getByLabelText("Phạm vi xuất bảng") as HTMLSelectElement;
    expect(within(scopeSelect).getByRole("option", { name: "Chọn số dòng đầu tiên" })).toBeInTheDocument();
    expect(within(scopeSelect).queryByRole("option", { name: "Giới hạn số dòng" })).toBeNull();

    // Advance notice announces 2 PDF files and actual per-file limit of 800 rows (12,000 cells / 15 cols)
    expect(dialog).toHaveTextContent(/1\.200 \/ 1\.200 dòng phù hợp/);
    expect(dialog).toHaveTextContent(/tối đa 800 dòng do giới hạn 12\.000 ô với 15 cột/);
    expect(dialog).toHaveTextContent(/tự động chia thành 2 tệp PDF/);

    // Switching to "Chọn số dòng đầu tiên" enforces actual max=800
    fireEvent.change(scopeSelect, { target: { value: "first" } });
    const firstInput = within(dialog).getByLabelText("Số dòng đầu tiên cần xuất") as HTMLInputElement;
    expect(firstInput).toHaveAttribute("max", "800");
    fireEvent.change(firstInput, { target: { value: "950" } });
    expect(firstInput.value).toBe("800");
    expect(dialog).toHaveTextContent(/Sẽ xuất 800 \/ 1\.200 dòng phù hợp/);

    // Switch back to "all" -> preview part 1 only
    fireEvent.change(scopeSelect, { target: { value: "all" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Xem trước phần 1/2" }));
    await screen.findByTitle("Xem trước tệp PDF (Phần 1/2)");
    expect(dialog).toHaveTextContent(/Đang xem trước Phần 1\/2 \(dòng 1–800 \/ 1\.200 dòng phù hợp\)/);
    expect(calls).toEqual([{ offset: 0, limit: 800 }]);

    // Start ZIP download, wait for Part 2 in-flight, then cancel
    calls.length = 0;
    fireEvent.click(within(dialog).getByRole("button", { name: "Tải ZIP (2 PDF)" }));
    const cancelBtn = await within(dialog).findByRole("button", { name: "Hủy xuất" });
    await waitFor(() => expect(calls).toEqual([{ offset: 0, limit: 800 }, { offset: 800, limit: 400 }]));
    fireEvent.click(cancelBtn);
    await waitFor(() => expect(part2Aborted).toBe(true));
    expect(await within(dialog).findByText("Đã hủy quá trình xuất báo biểu.")).toBeInTheDocument();
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(typeof releasePart2).toBe("function");
  }, 15000);

  it("exports full Age-months report (>1,000 rows) from ReportBuilder into a 2-PDF ZIP archive", async () => {
    prepareDom();
    const downloadSpy = vi.spyOn(chartExport, "downloadBlob").mockImplementation(() => undefined);
    const buckets = ["0-1 tháng", "1-6 tháng", "6-12 tháng", "12-24 tháng", "2-5 tuổi", "Trên 5 tuổi"].map((age_bucket, b) => ({
      age_bucket,
      total: 210 * (b + 1),
      rows: Array.from({ length: 210 }, (_, i) => ({
        disease_group: `Nhóm bệnh ${b * 210 + i + 1}`,
        case_count: 500 - i,
      })),
    })); // 6 x 210 = 1,260 rows (> 1,000)

    const originalFetch = backend((url) => {
      if (url.pathname.startsWith("/assets/fonts/be-vietnam-pro/")) return localFontFetch(url.pathname);
      if (url.pathname === "/api/reports/by-age-months") return response({ data_type: "predict_current", buckets });
      return undefined;
    });
    expect(originalFetch).toBeDefined();

    mount("reports", "vi");
    const typeSelect = await screen.findByLabelText("Loại báo cáo", undefined, { timeout: 3000 });
    fireEvent.change(typeSelect, { target: { value: "age" } });
    fireEvent.change(screen.getByLabelText("Định dạng báo cáo"), { target: { value: "pdf" } });
    const exportBtn = await screen.findByRole("button", { name: "Xuất báo cáo PDF" });
    await waitFor(() => expect(exportBtn).not.toBeDisabled());
    fireEvent.click(exportBtn);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Phạm vi xuất bảng")).toHaveValue("all");
    expect(dialog).toHaveTextContent(/1\.260 \/ 1\.260 dòng phù hợp/);
    expect(dialog).toHaveTextContent(/tự động chia thành 2 tệp PDF/);

    fireEvent.click(within(dialog).getByRole("button", { name: "Tải ZIP (2 PDF)" }));
    await waitFor(() => expect(downloadSpy).toHaveBeenCalledTimes(1), { timeout: 15000 });
    const [blob, filename] = downloadSpy.mock.calls[0];
    expect(filename).toBe("graduation-report-age.zip");
    const entries = parseZip(await readBlobBytes(blob));
    expect(entries.map(e => e.name)).toEqual([
      "graduation-report-age-part-01-of-02.pdf",
      "graduation-report-age-part-02-of-02.pdf",
    ]);
    for (const entry of entries) {
      expect(new TextDecoder().decode(entry.data.subarray(0, 5))).toBe("%PDF-");
    }
  }, 20000);

  it("paginates ExploreData sequentially using offset/limit without export_all and aborts if scope_cases drifts", async () => {
    prepareDom();
    const downloadSpy = vi.spyOn(chartExport, "downloadBlob").mockImplementation(() => undefined);
    const total = 1250;
    const allItems = Array.from({ length: total }, (_, i) => ({
      entity: `J${String(i).padStart(3, "0")}`,
      icd_code: `J${String(i).padStart(3, "0")}`,
      disease_name: `Bệnh hô hấp ${i + 1}`,
      case_count: total - i,
      share: 0.08,
    }));
    const exploreCalls: { offset: number; limit: number; exportAll: string | null; sort: string | null }[] = [];
    let driftAfterOffset = -1;

    backend((url) => {
      if (url.pathname.startsWith("/assets/fonts/be-vietnam-pro/")) return localFontFetch(url.pathname);
      if (url.pathname === "/api/analytics/explore/icd/age") {
        const offset = Number(url.searchParams.get("offset") ?? "0");
        const limit = Number(url.searchParams.get("limit") ?? "20");
        const exportAll = url.searchParams.get("export_all");
        const sort = url.searchParams.get("sort");
        exploreCalls.push({ offset, limit, exportAll, sort });
        const scopeCases = driftAfterOffset >= 0 && offset >= driftAfterOffset ? 999999 : 500000;
        return response({
          items: allItems.slice(offset, offset + limit),
          total,
          scope_count: total,
          scope_cases: scopeCases,
          offset,
          details: [],
          observed_periods: ["2025-04"],
        });
      }
      return undefined;
    });

    render(
      <PdfWorkspace title="Bệnh ICD theo độ tuổi" language="vi" permission="feature.disease_analytics" operator={operator}>
        <ExploreData kind="icd" view="age" />
      </PdfWorkspace>,
    );

    // Open "Toàn bộ số liệu" panel
    fireEvent.click(screen.getByRole("button", { name: /Toàn bộ số liệu/i }));
    await screen.findByText("J000");

    // Open direct table PDF dialog and select "Tất cả dòng phù hợp"
    exploreCalls.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Phạm vi xuất bảng")).toHaveValue("page");
    fireEvent.change(within(dialog).getByLabelText("Phạm vi xuất bảng"), { target: { value: "all" } });
    expect(dialog).toHaveTextContent(/tự động chia thành 2 tệp PDF/);

    fireEvent.click(within(dialog).getByRole("button", { name: "Tải ZIP (2 PDF)" }));
    await waitFor(() => expect(downloadSpy).toHaveBeenCalledTimes(1), { timeout: 15000 });

    // Verified: sequential paginated calls with valid limits (20/50/100), never export_all=true
    expect(exploreCalls.every(c => c.exportAll !== "true")).toBe(true);
    expect(exploreCalls.every(c => [20, 50, 100].includes(c.limit))).toBe(true);
    expect(exploreCalls.map(c => c.offset)).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200]);
    expect(exploreCalls.every(c => c.sort === "case_count")).toBe(true);
    const [blob, filename] = downloadSpy.mock.calls[0];
    expect(filename).toBe("graduation-icd-age.zip");
    expect(parseZip(await readBlobBytes(blob))).toHaveLength(2);

    // Now simulate data drift mid-export (scope_cases changes at offset 1000) -> aborts without downloading
    downloadSpy.mockClear();
    driftAfterOffset = 1000;
    fireEvent.click(within(dialog).getByRole("button", { name: "Tải ZIP (2 PDF)" }));
    expect(await within(dialog).findByRole("alert", {}, { timeout: 10000 })).toHaveTextContent(/Dữ liệu nguồn đã thay đổi.*phần 2\/2/);
    expect(downloadSpy).not.toHaveBeenCalled();
  }, 25000);

  it("uses English labels for Select first rows, multi-part notice, part-1 preview, and ZIP download", async () => {
    nativeDialog();
    vi.stubGlobal("fetch", vi.fn((url: string) => localFontFetch(url)));
    vi.spyOn(gateway, "send").mockResolvedValue(operator as never);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:en-part-1");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

    const report: PdfReport = {
      title: "Hospital encounters by age in months", language: "en", kind: "summary", defaultScope: "all",
      metrics: [{ label: "Encounters in these results", value: "120,500" }],
      tables: [makeTable("Data table", 1250, 3)],
    };
    render(<PdfWorkspace title="Reports" language="en" permission="feature.reports" operator={operator}>
      <PdfExportButton label="Export PDF" filename="age-en" capture={() => ({ identity: ["en-v1"], report })} />
    </PdfWorkspace>);

    fireEvent.click(screen.getByRole("button", { name: "Export PDF" }));
    const dialog = await screen.findByRole("dialog");
    const scopeSelect = within(dialog).getByLabelText("Table export scope") as HTMLSelectElement;
    expect(within(scopeSelect).getByRole("option", { name: "Select first rows" })).toBeInTheDocument();
    expect(within(scopeSelect).queryByRole("option", { name: "Limit rows" })).toBeNull();
    expect(dialog).toHaveTextContent(/Will export 1,250 \/ 1,250 matching rows/);
    expect(dialog).toHaveTextContent(/automatically split into 2 PDF files/);
    expect(within(dialog).getByRole("button", { name: "Download ZIP (2 PDFs)" })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Preview part 1/2" }));
    await screen.findByTitle("PDF preview (Part 1 of 2)");
    expect(dialog).toHaveTextContent(/Previewing Part 1 of 2 \(rows 1–1,000 of 1,250 matching rows\)/);
  }, 15000);
});
