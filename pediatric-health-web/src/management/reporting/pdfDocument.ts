import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import { PDF_MAX_CELLS, PDF_MAX_FIGURES, PDF_MAX_ROWS, reportWord, type PdfOptions, type PdfReport } from "./pdfTypes";
import { pdfSource } from "./pdfLabels";

const FONT = "BeVietnamPro";
const MARGIN = 14;
const BOTTOM = 16;
const ink = "#213b33";
const accent = "#206e59";
const muted = "#4e6660";
let fontFiles: Promise<ArrayBuffer[]> | undefined;

function fonts() {
  fontFiles ??= Promise.all(["Regular", "Bold"].map(async weight => {
    const result = await fetch(`/assets/fonts/be-vietnam-pro/BeVietnamPro-${weight}.ttf`);
    if (!result.ok) throw new Error("Không tải được phông chữ báo cáo / Report font is unavailable");
    const bytes = await result.arrayBuffer();
    if (bytes.byteLength < 1024 || new DataView(bytes).getUint32(0) !== 0x00010000)
      throw new Error("Phông chữ báo cáo không hợp lệ / Invalid report font");
    return bytes;
  })).catch(error => { fontFiles = undefined; throw error; });
  return fontFiles;
}

export async function renderPdf(report: PdfReport, options: PdfOptions, signal: AbortSignal) {
  const word = (vi: string, en: string) => reportWord(report.language, vi, en);
  const kind = report.kind ?? "summary";
  const documentKind = kind === "table" ? word("Bảng số liệu", "Data table") :
    kind === "chart" ? word("Biểu đồ", "Chart report") : word("Báo biểu tổng hợp", "Summary report");
  const tables = options.includeTable ? report.tables ?? [] : [];
  const plan = tables.map(table => {
    const total = table.total ?? table.page.length;
    const scope = !table.rows ? "page" : options.scope;
    const count = scope === "all" ? total : scope === "first" ? Math.min(options.first, total) : table.page.length;
    return { table, total, count, scope };
  });
  if (plan.reduce((sum, { count }) => sum + count, 0) > PDF_MAX_ROWS ||
      plan.reduce((sum, { count, table }) => sum + count * table.columns.length, 0) > PDF_MAX_CELLS)
    throw new Error(word("Bảng vượt giới hạn PDF. Hãy chọn trang hiện tại, giảm số dòng hoặc dùng CSV nếu có.",
      "The table exceeds the PDF limit. Export the current page, fewer rows, or use CSV where available."));

  const doc = new jsPDF({ format: "a4", orientation: options.landscape ? "landscape" : "portrait", compress: true, putOnlyUsedFonts: true });
  const [regular, bold] = await fonts();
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
  const system = word("Graduation · Phân tích sức khỏe trẻ em", "Graduation · Pediatric Health Analytics");
  doc.setProperties({ title: report.title, subject: documentKind, creator: "Graduation" });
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

  paragraph(system, 10, accent, "bold");
  if (options.institution.trim()) paragraph(options.institution.trim(), 9, muted);
  paragraph(documentKind, 9, muted);
  paragraph(report.title, 20, ink, "bold");
  const date = new Date().toLocaleDateString(report.language === "vi" ? "vi-VN" : "en-GB");
  paragraph(`${word("Ngày lập", "Prepared on")}  ${date}    ·    A4 ${options.landscape ? word("ngang", "landscape") : word("dọc", "portrait")}`, 9, muted);
  paragraph(`${word("Nguồn dữ liệu", "Data source")}  ${source}`, 9, muted);
  doc.setDrawColor(accent);
  doc.setLineWidth(0.4);
  doc.line(MARGIN, y + 1, w - MARGIN, y + 1);
  y += 4;
  if (report.filters?.length) {
    heading(word("Phạm vi và bộ lọc", "Scope and filters"));
    paragraph(report.filters.map(item => `${item.label}  ${item.value}`).join("   ·   "), 9);
  } else paragraph(word("Phạm vi theo nội dung và dữ liệu hiển thị của mục xuất.", "Scope follows the displayed data for this export."), 9, muted);
  if (options.includeSummary && report.metrics?.length) {
    heading(word("Chỉ số tổng hợp", "Summary measures"));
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
    heading(word("Lưu ý khi đọc", "Reading notes"));
    for (const note of report.notes) paragraph(note, 9, muted);
  }

  let imageCount = 0;
  let placedImages = 0;
  for (const figure of options.includeFigures ? report.figures ?? [] : []) {
    const images = await figure.images();
    imageCount += images.length;
    if (imageCount > PDF_MAX_FIGURES) throw new Error(word("Có quá nhiều biểu đồ. Hãy xuất từng biểu đồ hoặc bỏ chọn phần biểu đồ.",
      "There are too many charts. Export them individually or deselect charts."));
    for (const [index, image] of images.entries()) {
      signal.throwIfAborted();
      const bytes = new Uint8Array(await image.arrayBuffer());
      const size = doc.getImageProperties(bytes);
      const repeatedTitle = kind === "chart" && report.figures?.length === 1 && images.length === 1 && figure.title === report.title;
      const title = repeatedTitle ? "" : images.length > 1 ? `${figure.title} (${index + 1}/${images.length})` : figure.title;
      const description = [figure.description, figure.source && figure.source !== source ? figure.source : ""].filter(Boolean).join(" · ");
      const overhead = (title ? textHeight(title, 11, "bold") : 0) + (description ? textHeight(description, 9) + 1.6 : 0) + 7;
      const fullHeight = Math.min(width * size.height / size.width, h - MARGIN - BOTTOM - overhead);
      // A readable first figure belongs with the title and summary instead of starting on a separate page.
      const firstFigure = placedImages === 0 && doc.getNumberOfPages() === 1;
      const minimumHeight = Math.min(fullHeight, Math.max(fullHeight * (firstFigure ? 0.58 : 0.78), 62));
      reserve(overhead + minimumHeight);
      const scale = Math.min(width / size.width, (h - BOTTOM - y - overhead) / size.height);
      const imageHeight = size.height * scale;
      if (title) heading(title);
      if (description) paragraph(description, 9, muted);
      doc.addImage(bytes, "PNG", MARGIN + (width - size.width * scale) / 2, y, size.width * scale, imageHeight);
      y += imageHeight + 3;
      placedImages++;
    }
  }

  for (const { table, total, count, scope } of plan) {
    signal.throwIfAborted();
    const rows = scope !== "page" && table.rows && count ? await table.rows(count, signal) : table.page;
    signal.throwIfAborted();
    if (rows.length !== count) throw new Error(word("Phạm vi dữ liệu đã thay đổi. Hãy tải lại bảng rồi xuất lại.",
      "The data scope changed. Refresh the table before exporting again."));
    const range = scope === "page" && count && table.offset !== undefined ? ` (${table.offset + 1}–${table.offset + rows.length})` : "";
    const subtitle = [
      word(`Đã xuất ${rows.length}/${total} dòng${range}.`, `Exported ${rows.length}/${total} rows${range}.`),
      table.source && table.source !== source ? table.source : "",
      ...table.filters?.map(item => `${item.label}  ${item.value}`) ?? [],
    ].filter(Boolean).join("   ·   ");
    const tableIntro = textHeight(table.title, 11, "bold") + textHeight(subtitle, 9) + 7;
    const notesHeight = (table.notes ?? []).reduce((sum, note) => sum + textHeight(note, 8.5) + 1.6, 0);
    reserve(tableIntro + notesHeight + (rows.length ? 21 : 7));
    heading(table.title);
    paragraph(subtitle, 9, muted);
    for (const note of table.notes ?? []) paragraph(note, 8.5, muted);
    if (!rows.length) {
      paragraph(word("Không có dữ liệu phù hợp.", "No matching data."), 9, muted);
      continue;
    }
    autoTable(doc, {
      startY: y, margin: { top: MARGIN + 3, right: MARGIN, bottom: BOTTOM, left: MARGIN },
      head: [table.columns], body: rows, showHead: "everyPage",
      horizontalPageBreak: table.columns.length * 22 > width, horizontalPageBreakRepeat: 0,
      horizontalPageBreakBehaviour: "afterAllRows", rowPageBreak: "avoid",
      styles: { font: FONT, fontSize: 8.7, textColor: ink, cellPadding: 1.8, overflow: "linebreak", minCellWidth: 20, valign: "top" },
      columnStyles: Object.fromEntries((table.numeric ?? []).map(index => [index, { halign: "right" as const }])),
      headStyles: { fillColor: accent, textColor: "#ffffff", font: FONT, fontStyle: "bold" },
      alternateRowStyles: { fillColor: "#f2f7f5" },
      willDrawPage: ({ pageNumber }) => {
        if (pageNumber <= 1) return;
        const title = wrap(table.title, 8, "normal")[0];
        doc.setTextColor(muted);
        doc.text(title, MARGIN, MARGIN - 2);
      },
    });
    y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;
  }
  if (options.signature) {
    reserve(32);
    heading(word("Người lập báo cáo", "Prepared by"));
    paragraph(word("Ký và ghi rõ họ tên", "Signature and full name"), 9, muted);
    doc.setDrawColor(muted);
    doc.setLineWidth(0.2);
    doc.line(MARGIN, y + 13, MARGIN + 64, y + 13);
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor("#c8d9d2");
    doc.setLineWidth(0.25);
    doc.line(MARGIN, h - 13, w - MARGIN, h - 13);
    doc.setFont(FONT, "normal");
    doc.setTextColor(muted);
    doc.setFontSize(8);
    doc.text(`Graduation  ·  ${documentKind}`, MARGIN, h - 8);
    doc.text(`${word("Trang", "Page")} ${page}/${pages}`, w - MARGIN, h - 8, { align: "right" });
  }
  return doc.output("blob");
}
