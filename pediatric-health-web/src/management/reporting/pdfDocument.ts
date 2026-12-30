import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import { PDF_MAX_CELLS, PDF_MAX_FIGURES, PDF_MAX_ROWS, type PdfOptions, type PdfReport, type PdfRowSlice } from "./pdfTypes";
import { pdfDate, pdfNumber, pdfSource, pdfText } from "./pdfLabels";
import { pdfPartFilename, planPdfExport, type PdfExportPlan, type PdfPartPlan, type PdfTableSlicePlan } from "./pdfPartition";
import { buildZipBlob, type ZipEntry } from "./zipArchive";
import type { PdfMessage } from "../../i18n/domains/pdf";

const FONT = "BeVietnamPro";
const MARGIN = 14;
const BOTTOM = 16;
const ink = "#213b33";
const accent = "#206e59";
const muted = "#4e6660";
let fontFiles: Promise<ArrayBuffer[]> | undefined;

export type PdfExportProgress = {
  stage: "part" | "packaging";
  partNumber: number;
  totalParts: number;
  rowStart: number;
  rowEnd: number;
  totalRows: number;
};

export type PdfExportResult = {
  kind: "pdf" | "zip";
  blob: Blob;
  filename: string;
  parts: number;
};

type ConsistencyTracker = {
  seenKeys: Map<number, Set<string>>;
  exportedRows: Map<number, number>;
};

function fonts() {
  fontFiles ??= Promise.all(["Regular", "Bold"].map(async weight => {
    const result = await fetch(`/assets/fonts/be-vietnam-pro/BeVietnamPro-${weight}.ttf`);
    if (!result.ok) throw new Error("Missing PDF font");
    const bytes = await result.arrayBuffer();
    if (bytes.byteLength < 1024 || new DataView(bytes).getUint32(0) !== 0x00010000)
      throw new Error("Invalid PDF font");
    return bytes;
  })).catch(error => { fontFiles = undefined; throw error; });
  return fontFiles;
}

class DataChangedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataChangedError";
  }
}

function yieldToUi(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, 0);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function loadSliceRows(
  slicePlan: PdfTableSlicePlan,
  signal: AbortSignal,
  changedMessage: string,
  limitMessage: string,
  tracker?: ConsistencyTracker,
): Promise<string[][]> {
  const { table, count, offset, scope, total, tableIndex } = slicePlan;
  if (count === 0) {
    tracker?.exportedRows.set(tableIndex, (tracker.exportedRows.get(tableIndex) ?? 0));
    return [];
  }
  let batch: PdfRowSlice;
  if (scope === "page") {
    const baseOffset = table.offset ?? 0;
    const rel = Math.max(0, offset - baseOffset);
    const rows = table.page.length === count && rel === 0
      ? table.page
      : table.page.slice(rel, rel + count);
    batch = { rows };
  } else if (table.slice) {
    const loaded = await table.slice(offset, count, signal);
    batch = Array.isArray(loaded) ? { rows: loaded } : loaded;
  } else if (offset === 0 && table.rows) {
    batch = { rows: await table.rows(count, signal) };
  } else if (!table.rows && table.page.length >= offset + count) {
    batch = { rows: table.page.slice(offset, offset + count) };
  } else {
    throw new Error(limitMessage);
  }

  signal.throwIfAborted();
  if (batch.rows.length !== count) throw new DataChangedError(changedMessage);
  if (batch.total !== undefined && batch.total !== total) throw new DataChangedError(changedMessage);
  if (tracker) {
    if (batch.keys && batch.keys.length) {
      if (batch.keys.length !== count) throw new DataChangedError(changedMessage);
      let seen = tracker.seenKeys.get(tableIndex);
      if (!seen) {
        seen = new Set<string>();
        tracker.seenKeys.set(tableIndex, seen);
      }
      for (const key of batch.keys) {
        if (!key) continue;
        if (seen.has(key)) throw new DataChangedError(changedMessage);
        seen.add(key);
      }
    }
    tracker.exportedRows.set(tableIndex, (tracker.exportedRows.get(tableIndex) ?? 0) + batch.rows.length);
  }
  return batch.rows;
}

async function buildPdfDocument(
  report: PdfReport,
  options: PdfOptions,
  part: PdfPartPlan,
  plan: PdfExportPlan,
  signal: AbortSignal,
  tracker?: ConsistencyTracker,
): Promise<jsPDF> {
  const message = (key: PdfMessage, values?: Record<string, string>) => pdfText(report.language, key, values);
  const number = (value: number) => pdfNumber(value, report.language, 0);
  if (part.rows > PDF_MAX_ROWS || part.cells > PDF_MAX_CELLS) throw new Error(message("limit"));

  const multiPart = plan.parts.length > 1;
  const partBadge = multiPart
    ? message("partLabel", { part: number(part.partNumber), parts: number(plan.parts.length) })
    : "";
  const kind = report.kind ?? "summary";
  const documentKind = message(report.audience ?? kind);

  const doc = new jsPDF({ format: "a4", orientation: options.landscape ? "landscape" : "portrait", compress: true, putOnlyUsedFonts: true });
  const [regular, bold] = await fonts().catch(() => { throw new Error(message("fontError")); });
  for (const [style, bytes] of [["normal", regular], ["bold", bold]] as const) {
    const codes = new Uint8Array(bytes);
    let binary = "";
    for (let offset = 0; offset < codes.length; offset += 8192)
      binary += String.fromCharCode(...codes.subarray(offset, offset + 8192));
    doc.addFileToVFS(`${style}.ttf`, binary);
    doc.addFont(`${style}.ttf`, FONT, style);
  }
  signal.throwIfAborted();
  const source = report.source ?? pdfSource(report.language, "workspace");
  const systemTitle = message("brand");
  doc.setProperties({
    title: multiPart ? `${report.title} (${partBadge})` : report.title,
    subject: multiPart ? `${documentKind} · ${partBadge}` : documentKind,
    creator: systemTitle,
  });
  const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight(), width = w - MARGIN * 2;
  let y = MARGIN;
  const newPage = () => { doc.addPage(); y = MARGIN; };
  const reserve = (height: number) => { if (y + height > h - BOTTOM) newPage(); };
  function wrap(value: string, size: number, weight = "normal", lineWidth = width) {
    doc.setFont(FONT, weight);
    doc.setFontSize(size);
    return doc.splitTextToSize(value.normalize("NFC"), lineWidth) as string[];
  }
  const lineHeight = (size: number) => size * 0.41;
  const textHeight = (value: string, size: number, weight = "normal") => wrap(value, size, weight).length * lineHeight(size);
  function paragraph(value: string, size: number, color = ink, weight = "normal") {
    const lines = wrap(value, size, weight);
    doc.setTextColor(color);
    const step = lineHeight(size);
    for (const line of lines) {
      reserve(step);
      doc.text(line, MARGIN, y + step * 0.78);
      y += step;
    }
    y += 1.6;
  }
  function heading(value: string) {
    reserve(textHeight(value, 11, "bold") + 9);
    y += 2.5;
    paragraph(value, 11, accent, "bold");
  }

  paragraph(systemTitle, 10, accent, "bold");
  if (options.institution.trim()) paragraph(options.institution.trim(), 9, muted);
  paragraph(multiPart ? `${documentKind}  ·  ${partBadge}` : documentKind, 9, muted);
  paragraph(report.title, 20, ink, "bold");
  const date = pdfDate(new Date(), report.language);
  paragraph([`${message("prepared")}  ${date}`, `${message("source")}  ${source}`].join("    ·    "), 9, muted);
  doc.setDrawColor(accent);
  doc.setLineWidth(0.4);
  doc.line(MARGIN, y + 1, w - MARGIN, y + 1);
  y += 4;

  const partRangeValues = {
    part: number(part.partNumber),
    parts: number(plan.parts.length),
    from: number(part.rowStart),
    to: number(part.rowEnd),
    total: number(plan.totalMatchingRows),
    partRows: number(part.rows),
  };

  if (multiPart) {
    const rangeLine = part.rows > 0
      ? `${partBadge}   ·   ${message("partRowRange", partRangeValues)}`
      : partBadge;
    const perTableDetails = (report.tables?.length ?? 0) > 1
      ? part.slices.filter(item => item.count > 0).map(item =>
        `${item.table.title}: ${message("tableSliceRange", {
          from: number(item.offset + 1),
          to: number(item.offset + item.count),
        })} / ${number(item.total)}`,
      ).join("   ·   ")
      : "";
    const bannerLines = [
      ...wrap(rangeLine, 9.2, "bold", width - 8),
      ...(perTableDetails ? wrap(perTableDetails, 8.3, "normal", width - 8) : []),
    ];
    const bannerHeight = bannerLines.length * 3.8 + 5;
    reserve(bannerHeight + 2);
    doc.setFillColor("#e7f2ee");
    doc.rect(MARGIN, y, width, bannerHeight, "F");
    doc.setTextColor(accent);
    doc.setFont(FONT, "bold");
    doc.setFontSize(9.2);
    const titleLineCount = wrap(rangeLine, 9.2, "bold", width - 8).length;
    bannerLines.forEach((line, idx) => {
      if (idx === titleLineCount) {
        doc.setTextColor(muted);
        doc.setFont(FONT, "normal");
        doc.setFontSize(8.3);
      }
      doc.text(line, MARGIN + 4, y + 4.4 + idx * 3.8);
    });
    y += bannerHeight + 2.5;
    if (!(options.includeSummary && report.metrics?.length) && part.rows > 0) {
      paragraph(message("partDetailNotice", partRangeValues), 8.6, muted);
    }
  }

  if (report.filters?.length) {
    heading(message("scope"));
    paragraph(report.filters.map(item => item.label === message("scope") ? item.value : `${item.label}  ${item.value}`).join("   ·   "), 9);
  }
  if (options.includeSummary && report.metrics?.length) {
    heading(multiPart ? message("partSummaryHeading") : message("measures"));
    if (multiPart && part.rows > 0) paragraph(message("partSummaryNotice", partRangeValues), 8.6, muted);
    const count = options.landscape ? 3 : 2;
    const cellWidth = width / count;
    for (let index = 0; index < report.metrics.length; index += count) {
      const entries = report.metrics.slice(index, index + count).map(item => ({
        label: wrap(item.label, 8.5, "normal", cellWidth - 9),
        value: wrap(item.value, 11, "bold", cellWidth - 9),
      }));
      const height = Math.max(...entries.map(item => item.label.length * 3.5 + item.value.length * 4.5 + 7));
      reserve(height + 2);
      doc.setFillColor("#eef5f2");
      doc.rect(MARGIN, y, width, height, "F");
      entries.forEach((item, column) => {
        const x = MARGIN + column * cellWidth + 4;
        doc.setFont(FONT, "normal"); doc.setFontSize(8.5); doc.setTextColor(muted);
        item.label.forEach((line, row) => doc.text(line, x, y + 4.5 + row * 3.5));
        doc.setFont(FONT, "bold"); doc.setFontSize(11); doc.setTextColor(ink);
        item.value.forEach((line, row) => doc.text(line, x, y + 5.5 + item.label.length * 3.5 + row * 4.5));
      });
      y += height + 2;
    }
  }
  if (report.notes?.length) {
    for (const note of new Set(report.notes)) paragraph(note, 9, muted);
  }

  const hasFigures = options.includeFigures && Boolean(report.figures?.length);
  if (hasFigures && multiPart && part.partNumber > 1) {
    paragraph(message("partChartsInFirst", { parts: number(plan.parts.length) }), 8.6, muted);
  }

  let imageCount = 0;
  let placedImages = 0;
  for (const figure of hasFigures && (!multiPart || part.partNumber === 1) ? report.figures ?? [] : []) {
    const images = await figure.images();
    imageCount += images.length;
    if (imageCount > PDF_MAX_FIGURES) throw new Error(message("figureLimit"));
    for (const [index, image] of images.entries()) {
      signal.throwIfAborted();
      const bytes = new Uint8Array(await image.arrayBuffer());
      const size = doc.getImageProperties(bytes);
      if (!(size.width > 0 && size.height > 0)) throw new Error(message("imageError"));
      const repeatedTitle = images.length === 1 && figure.title === report.title;
      const title = repeatedTitle ? "" : images.length > 1 ? `${figure.title} (${index + 1}/${images.length})` : figure.title;
      const description = [figure.description, figure.source && figure.source !== source ? figure.source : ""].filter(Boolean).join(" · ");
      const legend = index === 0 ? figure.legend ?? [] : [];
      const columns = legend.length > 1 ? 2 : 1;
      const columnWidth = width / columns;
      const legendRows = Array.from({ length: Math.ceil(legend.length / columns) }, (_, row) =>
        legend.slice(row * columns, row * columns + columns).map(entry => ({
          ...entry, lines: wrap(entry.label, 8.5, "normal", columnWidth - 7),
        })),
      );
      const legendRowHeights = legendRows.map(row => Math.max(...row.map(entry => entry.lines.length)) * 3.6 + 1);
      const legendHeight = legendRowHeights.reduce((total, rowHeight) => total + rowHeight, 0);
      const usableHeight = h - MARGIN - BOTTOM;
      const headerOverhead = (title ? textHeight(title, 11, "bold") + 4.1 : 0) + (description ? textHeight(description, 9) + 1.6 : 0) + 3.5;
      const inlineLegend = legendHeight <= usableHeight * 0.35;
      const reservedLegend = inlineLegend ? legendHeight : (legendRowHeights[0] ?? 0);
      const maxImageHeight = Math.max(48, usableHeight - headerOverhead - reservedLegend);
      const fullHeight = Math.min(width * size.height / size.width, maxImageHeight);
      const firstFigure = placedImages === 0 && doc.getNumberOfPages() === 1;
      const minimumHeight = Math.min(fullHeight, firstFigure
        ? Math.max(fullHeight * 0.62, 52) : Math.max(fullHeight * 0.78, 62));
      reserve(headerOverhead + minimumHeight + reservedLegend);
      if (title) heading(title);
      if (description) paragraph(description, 9, muted);
      const remainingHeight = Math.max(36, h - BOTTOM - y - 3 - reservedLegend);
      const scale = Math.min(width / size.width, remainingHeight / size.height);
      const imageWidth = size.width * scale;
      const imageHeight = size.height * scale;
      doc.addImage(bytes, "PNG", MARGIN + (width - imageWidth) / 2, y, imageWidth, imageHeight);
      y += imageHeight + 3;
      doc.setFont(FONT, "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(ink);
      for (const [rowIndex, row] of legendRows.entries()) {
        const rowHeight = legendRowHeights[rowIndex];
        reserve(rowHeight);
        doc.setFont(FONT, "normal");
        doc.setFontSize(8.5);
        doc.setTextColor(ink);
        row.forEach((entry, column) => {
          const x = MARGIN + column * columnWidth;
          if (entry.color) {
            doc.setFillColor(entry.color);
            doc.circle(x + 1, y + 1.7, 1, "F");
          }
          entry.lines.forEach((line, lineIndex) => doc.text(line, x + (entry.color ? 4 : 0), y + 2.8 + lineIndex * 3.6));
        });
        y += rowHeight;
      }
      placedImages++;
    }
  }

  const changedMessage = message("changed");
  const limitMessage = message("limit");
  for (const slicePlan of part.slices) {
    signal.throwIfAborted();
    const { table, total, count, scope, offset } = slicePlan;
    const rows = await loadSliceRows(slicePlan, signal, changedMessage, limitMessage, tracker);
    signal.throwIfAborted();
    const range = multiPart && rows.length > 0
      ? ` (${message("tableSliceRange", { from: number(offset + 1), to: number(offset + rows.length) })} · ${partBadge})`
      : scope === "page" && count && table.offset !== undefined && total > count
        ? ` (${number(table.offset + 1)}–${number(table.offset + rows.length)})`
        : scope === "first" && rows.length > 0 && total > rows.length
          ? ` (${message("tableSliceRange", { from: number(1), to: number(rows.length) })})`
          : "";
    const title = table.title === report.title ? "" : table.title;
    const subtitle = [
      message("rows", { shown: number(rows.length), total: number(total) }) + range,
      table.source && table.source !== source ? table.source : "",
      ...table.filters?.filter(item => !report.filters?.some(filter => filter.label === item.label && filter.value === item.value))
        .map(item => `${item.label}  ${item.value}`) ?? [],
    ].filter(Boolean).join("   ·   ");
    const notes = [...new Set(table.notes ?? [])].filter(note => !report.notes?.includes(note));
    const tableIntro = (title ? textHeight(title, 11, "bold") : 0) + textHeight(subtitle, 9) + 7;
    const notesHeight = notes.reduce((sum, note) => sum + textHeight(note, 8.5) + 1.6, 0);
    reserve(tableIntro + notesHeight + (rows.length ? 21 : 7));
    if (title) heading(title);
    paragraph(subtitle, 9, muted);
    for (const note of notes) paragraph(note, 8.5, muted);
    if (!rows.length) {
      paragraph(message("empty"), 9, muted);
      continue;
    }
    const numericColumns = new Set(table.numeric ?? []);
    autoTable(doc, {
      startY: y, margin: { top: MARGIN + 3, right: MARGIN, bottom: BOTTOM, left: MARGIN },
      head: [table.columns], body: rows, showHead: "everyPage",
      horizontalPageBreak: table.columns.length * 22 > width, horizontalPageBreakRepeat: 0,
      horizontalPageBreakBehaviour: "afterAllRows", rowPageBreak: "avoid",
      styles: { font: FONT, fontSize: 8.7, textColor: ink, cellPadding: 1.8, overflow: "linebreak", minCellWidth: 20, valign: "top" },
      columnStyles: Object.fromEntries((table.numeric ?? []).map(index => [index, { halign: "right" as const }])),
      headStyles: { fillColor: accent, textColor: "#ffffff", font: FONT, fontStyle: "bold" },
      didParseCell: ({ section, column, cell }) => {
        if (section === "head" && numericColumns.has(column.index)) cell.styles.halign = "right";
      },
      alternateRowStyles: { fillColor: "#f2f7f5" },
      willDrawPage: ({ pageNumber }) => {
        if (pageNumber <= 1) return;
        const pageHeader = wrap(multiPart ? `${table.title} · ${partBadge}` : table.title, 8, "normal")[0];
        doc.setTextColor(muted);
        doc.text(pageHeader, MARGIN, MARGIN - 2);
      },
    });
    y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;
  }
  if (options.signature) {
    reserve(32);
    heading(message("signature"));
    paragraph(message("sign"), 9, muted);
    doc.setDrawColor(muted);
    doc.setLineWidth(0.2);
    doc.line(MARGIN, y + 13, MARGIN + 64, y + 13);
  }
  const pages = doc.getNumberOfPages();
  const footerLeft = multiPart ? `${systemTitle}  ·  ${partBadge}` : systemTitle;
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor("#c8d9d2");
    doc.setLineWidth(0.25);
    doc.line(MARGIN, h - 13, w - MARGIN, h - 13);
    doc.setFont(FONT, "normal");
    doc.setTextColor(muted);
    doc.setFontSize(8);
    doc.text(footerLeft, MARGIN, h - 8);
    doc.text(`${message("page")} ${page}/${pages}`, w - MARGIN, h - 8, { align: "right" });
  }
  return doc;
}

export async function renderPdf(report: PdfReport, options: PdfOptions, signal: AbortSignal): Promise<Blob> {
  const plan = planPdfExport(report, options);
  if (plan.exceedsSingleFile) throw new Error(pdfText(report.language, "limit"));
  const doc = await buildPdfDocument(report, options, plan.parts[0], plan, signal);
  return doc.output("blob");
}

export async function renderPdfPart(
  report: PdfReport,
  options: PdfOptions,
  partIndex: number,
  signal: AbortSignal,
): Promise<Blob> {
  const plan = planPdfExport(report, options);
  if (plan.exceedsSingleFile && !plan.canSplit) throw new Error(pdfText(report.language, "limit"));
  const part = plan.parts[partIndex];
  if (!part) throw new Error(pdfText(report.language, "limit"));
  const doc = await buildPdfDocument(report, options, part, plan, signal);
  return doc.output("blob");
}

export async function exportPdfPackage(
  report: PdfReport,
  options: PdfOptions,
  filename: string,
  signal: AbortSignal,
  hooks?: {
    onProgress?: (progress: PdfExportProgress) => void;
    beforePart?: (part: PdfPartPlan, plan: PdfExportPlan) => void | Promise<void>;
    afterPart?: (part: PdfPartPlan, plan: PdfExportPlan) => void | Promise<void>;
  },
): Promise<PdfExportResult> {
  const plan = planPdfExport(report, options);
  const cleanName = filename.replace(/\.(?:pdf|zip)$/i, "");
  if (plan.exceedsSingleFile && !plan.canSplit) throw new Error(pdfText(report.language, "limit"));
  if (plan.parts.length <= 1) {
    const blob = await renderPdf(report, options, signal);
    return { kind: "pdf", blob, filename: `${cleanName}.pdf`, parts: 1 };
  }

  const tracker: ConsistencyTracker = { seenKeys: new Map(), exportedRows: new Map() };
  const entries: ZipEntry[] = [];
  const totalParts = plan.parts.length;
  const number = (value: number) => pdfNumber(value, report.language, 0);
  const changedMessage = pdfText(report.language, "changed");

  for (const part of plan.parts) {
    signal.throwIfAborted();
    await hooks?.beforePart?.(part, plan);
    signal.throwIfAborted();
    hooks?.onProgress?.({
      stage: "part",
      partNumber: part.partNumber,
      totalParts,
      rowStart: part.rowStart,
      rowEnd: part.rowEnd,
      totalRows: plan.totalExportRows,
    });
    await yieldToUi(signal);
    let doc: jsPDF;
    try {
      doc = await buildPdfDocument(report, options, part, plan, signal, tracker);
    } catch (failure) {
      if (signal.aborted) throw failure;
      const reason = failure instanceof Error ? failure.message : String(failure);
      if (failure instanceof DataChangedError || reason === changedMessage) {
        throw new Error(pdfText(report.language, "partChanged", {
          part: number(part.partNumber),
          parts: number(totalParts),
        }));
      }
      throw new Error(pdfText(report.language, "partFailed", {
        part: number(part.partNumber),
        parts: number(totalParts),
        reason,
      }));
    }
    signal.throwIfAborted();
    await hooks?.afterPart?.(part, plan);
    signal.throwIfAborted();
    entries.push({
      name: pdfPartFilename(cleanName, part.partNumber, totalParts),
      bytes: new Uint8Array(doc.output("arraybuffer")),
    });
  }

  // Completeness invariant: verify every table exported exact planned row count.
  const plannedByTable = new Map<number, number>();
  for (const part of plan.parts) {
    for (const slice of part.slices) {
      plannedByTable.set(slice.tableIndex, (plannedByTable.get(slice.tableIndex) ?? 0) + slice.count);
    }
  }
  for (const [tableIndex, expected] of plannedByTable) {
    if ((tracker.exportedRows.get(tableIndex) ?? 0) !== expected) {
      throw new Error(pdfText(report.language, "partChanged", {
        part: number(totalParts),
        parts: number(totalParts),
      }));
    }
  }

  signal.throwIfAborted();
  hooks?.onProgress?.({
    stage: "packaging",
    partNumber: totalParts,
    totalParts,
    rowStart: 1,
    rowEnd: plan.totalExportRows,
    totalRows: plan.totalExportRows,
  });
  await yieldToUi(signal);
  const blob = buildZipBlob(entries);
  return { kind: "zip", blob, filename: `${cleanName}.zip`, parts: totalParts };
}
