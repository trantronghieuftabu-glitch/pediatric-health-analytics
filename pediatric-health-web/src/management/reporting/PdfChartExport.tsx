import type { RefObject } from "react";
import { useWords } from "../state/locale";
import { PdfExportButton, usePdfSource, usePdfWorkspace } from "./PdfExport";
import { chartSvg, embeddedFontStyle, svgPng, waitForChart } from "./chartExport";
import { PDF_MAX_FIGURES, type PdfReport, type PdfTable, type ReportLanguage, type ReportLabel } from "./pdfTypes";
import { pdfCategory, pdfDiseaseName, pdfText, pdfTitle, workspacePdfSource } from "./pdfLabels";

const svgSelector = "svg.recharts-surface, svg.mc-season-svg, svg[role=img]";
const matrixSelector = "table.mc-heatmap, table.mc-heat-table, .mc-province-matrix table";
const xml = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);

function colorOf(cell: HTMLTableCellElement) {
  const child = cell.querySelector("button, [data-value]");
  const color = getComputedStyle(child ?? cell).backgroundColor;
  return /^rgba?\([\d., %]+\)$/.test(color) && color !== "rgba(0, 0, 0, 0)" ? color : "#eef4f1";
}

function matrixSvg(table: HTMLTableElement, format: (text: string) => string, fontStyle = "") {
  // Keep heatmap cells and period labels in readable, bounded panels.
  const rows = [...table.rows];
  const header = rows[0];
  if (!header || rows.length < 2) return [];
  const panels: string[] = [];
  const styleBlock = fontStyle ? `<style>${fontStyle}</style>` : "";
  const family = fontStyle ? "Be Vietnam Export,sans-serif" : "Arial,sans-serif";
  for (let startRow = 1; startRow < rows.length; startRow += 24) {
    for (let col = 1; col < header.cells.length; col += 10) {
      const indices = [0, ...Array.from({ length: Math.min(10, header.cells.length - col) }, (_, index) => col + index)];
      const page = [header, ...rows.slice(startRow, startRow + 24)];
      const width = 176 + (indices.length - 1) * 68, height = page.length * 30 + 22;
      const cells = page.flatMap((row, r) => indices.map((column, c) => {
        const cell = row.cells[column];
        if (!cell) return "";
        const x = c === 0 ? 4 : 176 + (c - 1) * 68, y = r * 30 + 6;
        const label = format((cell.querySelector("button")?.innerText ?? cell.innerText).replace(/\s+/g, " ").trim());
        const limit = c ? 11 : 26;
        const shown = label.length > limit ? label.slice(0, limit - 1) + "…" : label;
        return `<rect x="${x}" y="${y}" width="${c ? 65 : 169}" height="27" rx="3" fill="${r && c ? colorOf(cell) : "#e9f2ee"}"/><text x="${x + 5}" y="${y + 18}">${xml(shown)}</text>`;
      })).join("");
      panels.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${styleBlock}<rect width="100%" height="100%" fill="#ffffff"/><g font-family="${family}" font-size="11" fill="#183a31">${cells}</g></svg>`);
    }
  }
  return panels;
}

const visible = (node: Element) => node.getClientRects().length > 0;
const charts = (root: HTMLElement) => [...root.querySelectorAll<SVGSVGElement>(svgSelector)].filter(visible);
const matrices = (root: HTMLElement) => [...root.querySelectorAll<HTMLTableElement>(matrixSelector)].filter(visible);
const chartLegendNodes = (root: HTMLElement, paper: boolean) => [...root.querySelectorAll<HTMLElement>(
  `.mc-plot-legend li, .mc-chart-key li, .mc-bubble-legend li, ${paper
    ? ".mc-disease-legend li, .mc-gender-code-legend li" : ".mc-disease-legend button"}`,
)].filter(visible);

function printableChartLegend(root: HTMLElement, format: (value: string) => string, language: ReportLanguage) {
  return chartLegendNodes(root, true).filter(node => !node.closest(".mc-plot-legend") ||
    !node.querySelector('[aria-pressed="false"]')).flatMap(node => {
    const identity = node.querySelector(".mc-icd-series-identity") ?? (node.closest(".mc-gender-code-legend") ? node : null);
    const code = identity?.querySelector("b")?.textContent?.trim();
    const disease = identity?.querySelector("span")?.textContent?.trim();
    const name = node.querySelector<HTMLElement>("span");
    const value = (identity ? node.querySelector(".mc-icd-series-count b") : node.querySelector("b"))?.textContent?.trim();
    const label = code && disease ? `${code} · ${pdfDiseaseName(disease, language)}` : format((name?.innerText ?? node.innerText).trim());
    if (!label) return [];
    const mark = node.querySelector("i, svg line");
    const style = mark && getComputedStyle(mark);
    const rgb = (mark?.localName === "line" ? style?.stroke : style?.backgroundColor)?.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
    const color = rgb && "#" + rgb.slice(1).map(channel => Number(channel).toString(16).padStart(2,"0")).join("");
    return [{ label: value ? `${label} · ${value}` : label, color: color || undefined }];
  });
}

const MAX_SINGLE_PAGE_CHART_HEIGHT = 1100;
const VERTICAL_PANEL_MAX_HEIGHT = 900;

type VerticalPanel = {
  y: number;
  height: number;
  preserveBottomAxis?: { top: number; height: number };
};

/**
 * Splits only genuinely tall charts vertically along data-row boundaries (never horizontally),
 * keeping the full chart width and repeating the bottom X-axis on every slice.
 */
export function planVerticalChartPanels(svg: SVGSVGElement, width: number, height: number): VerticalPanel[] {
  if (!(height > MAX_SINGLE_PAGE_CHART_HEIGHT && height > width * 1.15)) {
    return [{ y: 0, height }];
  }
  const svgRect = svg.getBoundingClientRect();
  const xAxisNode = svg.querySelector<SVGGElement>(".recharts-xAxis");
  const xAxisRect = xAxisNode?.getBoundingClientRect();
  const hasBottomAxis = Boolean(
    xAxisRect && xAxisRect.height > 0 && svgRect.height > 0 && (xAxisRect.top - svgRect.top) > height * 0.5,
  );
  const axisTop = hasBottomAxis ? Math.max(0, Math.floor(xAxisRect!.top - svgRect.top) - 4) : height;
  const axisHeight = hasBottomAxis ? Math.max(0, Math.ceil(height - axisTop)) : 0;

  const tickNodes = [...svg.querySelectorAll<SVGGElement>(".recharts-yAxis .recharts-cartesian-axis-tick")];
  const rowCenters = tickNodes
    .map(node => {
      const rect = node.getBoundingClientRect();
      return rect.height > 0 ? rect.top + rect.height / 2 - svgRect.top : Number.NaN;
    })
    .filter(y => Number.isFinite(y) && y > 0 && y < axisTop)
    .sort((a, b) => a - b);

  if (rowCenters.length >= 2) {
    const boundaries: number[] = [0];
    for (let i = 0; i < rowCenters.length - 1; i++) {
      boundaries.push((rowCenters[i] + rowCenters[i + 1]) / 2);
    }
    boundaries.push(axisTop);

    const panels: VerticalPanel[] = [];
    const maxDataHeight = Math.max(240, VERTICAL_PANEL_MAX_HEIGHT - axisHeight);
    let startIdx = 0;
    while (startIdx < rowCenters.length) {
      let endIdx = startIdx + 1;
      while (endIdx < rowCenters.length && (boundaries[endIdx + 1] - boundaries[startIdx]) <= maxDataHeight) {
        endIdx++;
      }
      const isLast = endIdx >= rowCenters.length;
      const y = boundaries[startIdx];
      const panelHeight = isLast ? height - y : boundaries[endIdx] - y;
      panels.push({
        y,
        height: panelHeight,
        preserveBottomAxis: !isLast && axisHeight > 0 ? { top: axisTop, height: axisHeight } : undefined,
      });
      startIdx = endIdx;
    }
    return panels;
  }

  // Fallback for tall SVGs without Recharts Y-axis ticks: split vertically only, keeping full width.
  const panels: VerticalPanel[] = [];
  for (let y = 0; y < height;) {
    const panelHeight = Math.min(VERTICAL_PANEL_MAX_HEIGHT, height - y);
    panels.push({ y, height: panelHeight });
    y += panelHeight;
  }
  return panels;
}

export async function figureImages(root: HTMLElement, title: string, description: string, paper: boolean,
  language: ReportLanguage = "vi", text = (value: string) => pdfCategory(value, language)) {
  await waitForChart(root);
  const figures: string[] = [];
  for (const svg of charts(root)) {
    const { width, height } = svg.getBoundingClientRect();
    const panels = paper ? planVerticalChartPanels(svg, width, height) : [{ y: 0, height }];
    if (panels.length > 1) {
      for (const panel of panels) {
        if (figures.length >= PDF_MAX_FIGURES) throw new Error(pdfText(language, "figureLimit"));
        figures.push(await chartSvg(
          root,
          { title, caption: description, text },
          svg,
          { x: 0, y: panel.y, width, height: panel.height, preserveBottomAxis: panel.preserveBottomAxis },
          true,
          false,
        ));
      }
    } else {
      figures.push(await chartSvg(root, { title, caption: description,
        annotations: paper ? undefined : chartLegendNodes(root, false).map(node => node.innerText.trim()).filter(Boolean), text }, svg, undefined, paper, false));
    }
  }
  const matrixNodes = matrices(root);
  if (matrixNodes.length) {
    const fontStyle = await embeddedFontStyle().catch(() => "");
    for (const matrix of matrixNodes) figures.push(...matrixSvg(matrix, paper ? text : value => value, fontStyle));
  }
  if (!figures.length) throw new Error(pdfText(language, "chartMissing"));
  if (figures.length > PDF_MAX_FIGURES) throw new Error(pdfText(language, "figureLimit"));
  const images: Blob[] = [];
  for (const figure of figures) images.push(await svgPng(figure));
  return images;
}

export async function joinChartImages(images: Blob[], language: ReportLanguage = "vi") {
  if (images.length === 1) return images[0];
  const bitmaps: ImageBitmap[] = [];
  try {
    for (const image of images) bitmaps.push(await createImageBitmap(image));
    const width = Math.max(...bitmaps.map(image => image.width));
    const height = bitmaps.reduce((sum, image) => sum + image.height, 0);
    const scale = Math.min(1, 8192 / Math.max(width, height));
    if (scale < 0.3) throw new Error(pdfText(language, "imageLimit"));
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(width * scale); canvas.height = Math.ceil(height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error(pdfText(language, "imageError"));
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
    let y = 0;
    for (const image of bitmaps) {
      context.drawImage(image, 0, y, image.width * scale, image.height * scale);
      y += image.height * scale;
    }
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error(pdfText(language, "imageError"))), "image/png"));
  } finally { bitmaps.forEach(image => image.close()); }
}

export function PdfChartExport({ root, title, description, imageDescription, identity, enabled = true, table, register = true, permission, includeValues, dataSource, filters, notes, audience, formatText, summarySelector }: {
  root: RefObject<HTMLElement>; title: string; description?: string; identity: readonly unknown[];
  enabled?: boolean; table?: () => PdfTable | undefined; register?: boolean; permission?: string; includeValues?: boolean; dataSource?: string;
  imageDescription?: string; filters?: ReportLabel[]; notes?: string[]; audience?: PdfReport["audience"]; formatText?: (value: string) => string;
  summarySelector?: string;
}) {
  const workspace = usePdfWorkspace();
  const { language, say } = useWords();
  const titleForPrint = pdfTitle(title, language);
  const sourceLabel = dataSource ?? workspacePdfSource(language, permission ?? workspace?.requirements[0]);
  const read = (summary = false) => {
    const source = (summary && summarySelector && root.current?.querySelector<HTMLElement>(summarySelector)) || root.current;
    const unit = description ?? "";
    const format = (value: string) => formatText?.(value) ?? pdfCategory(value, language);
    const legend = source ? printableChartLegend(source, format, language) : [];
    const patterns = [...(source?.querySelectorAll(".mc-gender-patterns > span") ?? [])]
      .map((node, index) => `${format(node.textContent ?? "")} (${index ? say(`vạch ${index * 45}°`, `${index * 45}° stripes`) : say("màu đặc", "solid")})`);
    const caption = [unit, patterns.join(" · ")].filter(Boolean).join(" · ");
    const figures = source ? [{ title: titleForPrint, description: caption, source: sourceLabel, legend,
      images: () => figureImages(source, titleForPrint, unit, true, language, format) }] : [];
    const data = table?.();
    const report: PdfReport = { title: titleForPrint, language, kind: "chart", source: sourceLabel, figures, filters, notes, audience,
      tables: data ? [{ ...data, source: sourceLabel }] : undefined };
    return { report, requirements: permission ? [permission] : undefined, identity: [source, ...identity, caption, JSON.stringify(legend),
      ...Array.from(source?.querySelectorAll(".mc-plot-legend [aria-pressed], .recharts-brush-texts") ?? [])
        .map(item => (item.getAttribute("aria-pressed") ?? "") + item.textContent)] };
  };
  usePdfSource(root, () => read(true), enabled && !!workspace && register);
  if (!workspace || !enabled) return null;
  return <PdfExportButton label={say("Xuất biểu đồ", "Export chart")} filename="graduation-chart" capture={() => read()} includeValues={includeValues}
    png={async () => joinChartImages(await figureImages(root.current!, titleForPrint, [imageDescription ?? description, sourceLabel].filter(Boolean).join(" · "), false, language), language)} />;
}
