import type { RefObject } from "react";
import { useWords } from "../state/locale";
import { PdfExportButton, usePdfSource, usePdfWorkspace } from "./PdfExport";
import { chartSvg, svgPng, waitForChart } from "./chartExport";
import type { PdfReport, PdfTable } from "./pdfTypes";
import { pdfTitle, workspacePdfSource } from "./pdfLabels";

const svgSelector = "svg.recharts-surface, svg.mc-season-svg, svg[role=img]";
const matrixSelector = "table.mc-heatmap, table.mc-heat-table, .mc-province-matrix table";
const xml = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);

function colorOf(cell: HTMLTableCellElement) {
  const child = cell.querySelector("button, [data-value]");
  const color = getComputedStyle(child ?? cell).backgroundColor;
  return /^rgba?\([\d., %]+\)$/.test(color) && color !== "rgba(0, 0, 0, 0)" ? color : "#eef4f1";
}

function matrixSvg(table: HTMLTableElement) {
  // Keep heatmap cells and period labels in readable, bounded panels.
  const rows = [...table.rows];
  const header = rows[0];
  if (!header || rows.length < 2) return [];
  const panels: string[] = [];
  for (let startRow = 1; startRow < rows.length; startRow += 24) {
    for (let col = 1; col < header.cells.length; col += 10) {
      const indices = [0, ...Array.from({ length: Math.min(10, header.cells.length - col) }, (_, index) => col + index)];
      const page = [header, ...rows.slice(startRow, startRow + 24)];
      const width = 176 + (indices.length - 1) * 68, height = page.length * 30 + 22;
      const cells = page.flatMap((row, r) => indices.map((column, c) => {
        const cell = row.cells[column];
        if (!cell) return "";
        const x = c === 0 ? 4 : 176 + (c - 1) * 68, y = r * 30 + 6;
        const label = (cell.querySelector("button")?.innerText ?? cell.innerText).replace(/\s+/g, " ").trim();
        const limit = c ? 11 : 26;
        const shown = label.length > limit ? label.slice(0, limit - 1) + "…" : label;
        return `<rect x="${x}" y="${y}" width="${c ? 65 : 169}" height="27" rx="3" fill="${r && c ? colorOf(cell) : "#e9f2ee"}"/><text x="${x + 5}" y="${y + 18}">${xml(shown)}</text>`;
      })).join("");
      panels.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#ffffff"/><g font-family="Arial,sans-serif" font-size="11" fill="#183a31">${cells}</g></svg>`);
    }
  }
  return panels;
}

const visible = (node: Element) => node.getClientRects().length > 0;
const charts = (root: HTMLElement) => [...root.querySelectorAll<SVGSVGElement>(svgSelector)].filter(visible);
const matrices = (root: HTMLElement) => [...root.querySelectorAll<HTMLTableElement>(matrixSelector)].filter(visible);
const displayedLegend = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(
  ".mc-plot-legend li, .mc-chart-key li, .mc-disease-legend button, .mc-bubble-legend li",
)].filter(visible).map(node => node.innerText.trim()).filter(Boolean);

export async function figureImages(root: HTMLElement, title: string, description: string, paper: boolean) {
  await waitForChart(root);
  const figures: string[] = [];
  for (const svg of charts(root)) {
    const { width, height } = svg.getBoundingClientRect();
    if (paper && (width > 1320 || height > 980)) {
      for (let y = 0; y < height;) {
        const panelHeight = Math.min(940, height - y);
        for (let x = 0; x < width;) {
          if (figures.length >= 18) throw new Error("Biểu đồ quá lớn để xuất PDF / The chart exceeds the PDF size limit");
          const panelWidth = Math.min(1200, width - x);
          figures.push(await chartSvg(root, { title, caption: description }, svg, { x, y, width: panelWidth, height: panelHeight }, true, false));
          x += panelWidth === width - x ? panelWidth : panelWidth - 75;
        }
        y += panelHeight === height - y ? panelHeight : panelHeight - 60;
      }
    } else {
      figures.push(await chartSvg(root, { title, caption: description, annotations: displayedLegend(root) }, svg, undefined, paper, false));
    }
  }
  for (const matrix of matrices(root)) figures.push(...matrixSvg(matrix));
  if (!figures.length) throw new Error("Chưa có biểu đồ có thể xuất / No printable chart is available");
  if (figures.length > 18) throw new Error("Biểu đồ vượt giới hạn xuất / The chart exceeds the export limit");
  const images: Blob[] = [];
  for (const figure of figures) images.push(await svgPng(figure));
  return images;
}

export async function joinChartImages(images: Blob[]) {
  if (images.length === 1) return images[0];
  const bitmaps: ImageBitmap[] = [];
  try {
    for (const image of images) bitmaps.push(await createImageBitmap(image));
    const width = Math.max(...bitmaps.map(image => image.width));
    const height = bitmaps.reduce((sum, image) => sum + image.height, 0);
    const scale = Math.min(1, 8192 / Math.max(width, height));
    if (scale < 0.3) throw new Error("Biểu đồ dài. Hãy chọn PDF để in nhiều trang / Use PDF for this long chart");
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(width * scale); canvas.height = Math.ceil(height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Không tạo được ảnh / Image export is unavailable");
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
    let y = 0;
    for (const image of bitmaps) {
      context.drawImage(image, 0, y, image.width * scale, image.height * scale);
      y += image.height * scale;
    }
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Không tạo được PNG / PNG export failed")), "image/png"));
  } finally { bitmaps.forEach(image => image.close()); }
}

export function PdfChartExport({ root, title, description, identity, enabled = true, table, register = true, permission, includeValues, dataSource }: {
  root: RefObject<HTMLElement>; title: string; description?: string; identity: readonly unknown[];
  enabled?: boolean; table?: () => PdfTable | undefined; register?: boolean; permission?: string; includeValues?: boolean; dataSource?: string;
}) {
  const workspace = usePdfWorkspace();
  const { language, say } = useWords();
  const titleForPrint = pdfTitle(title, language);
  const sourceLabel = dataSource ?? workspacePdfSource(language, permission ?? workspace?.requirements[0]);
  const read = () => {
    const source = root.current;
    const unit = description ?? "";
    const labels = source ? displayedLegend(source) : [];
    const descriptionText = [unit, ...labels].filter(Boolean).join(" · ");
    const figures = source ? [{ title: titleForPrint, description: descriptionText, source: sourceLabel,
      images: () => figureImages(source, titleForPrint, unit, true) }] : [];
    const data = table?.();
    const report: PdfReport = { title: titleForPrint, language, kind: "chart", source: sourceLabel, figures,
      tables: data ? [{ ...data, source: sourceLabel }] : undefined };
    return { report, requirements: permission ? [permission] : undefined, identity: [source, ...identity, descriptionText,
      ...Array.from(source?.querySelectorAll(".mc-plot-legend [aria-pressed], .recharts-brush-texts") ?? [])
        .map(item => (item.getAttribute("aria-pressed") ?? "") + item.textContent)] };
  };
  usePdfSource(root, read, enabled && !!workspace && register);
  if (!workspace || !enabled) return null;
  return <PdfExportButton label={say("Xuất biểu đồ", "Export chart")} filename="graduation-chart" capture={read} includeValues={includeValues}
    png={async () => joinChartImages(await figureImages(root.current!, titleForPrint, [description, sourceLabel].filter(Boolean).join(" · "), false))} />;
}
