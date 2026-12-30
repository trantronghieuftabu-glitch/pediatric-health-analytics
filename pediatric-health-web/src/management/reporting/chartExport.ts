export type ChartSnapshot = { title: string; caption: string; annotations?: string[]; text?: (value: string) => string };
const namespace = "http://www.w3.org/2000/svg";
let fontCache: Promise<string[]> | undefined;
const readDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error("Không đọc được phông chữ.")); reader.readAsDataURL(blob);
});
async function localFonts() {
  if (!fontCache) fontCache = Promise.all(["Regular", "Medium", "SemiBold"].map(async (weight) => {
    const response = await fetch(`/assets/fonts/be-vietnam-pro/BeVietnamPro-${weight}.ttf`);
    if (!response.ok) throw new Error("Không tải được phông chữ tiếng Việt để xuất ảnh.");
    const blob = await response.blob();
    if (blob.size < 1000) throw new Error("Phông chữ xuất ảnh không hợp lệ.");
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result as ArrayBuffer); reader.onerror = reject; reader.readAsArrayBuffer(blob.slice(0, 4)); });
    const signature = new Uint8Array(bytes);
    if (![0, 1, 0, 0].every((value, index) => signature[index] === value)) throw new Error("Tệp phông chữ cục bộ không phải TrueType hợp lệ.");
    return readDataUrl(blob);
  })).catch((error) => { fontCache = undefined; throw error; });
  return fontCache;
}
export async function embeddedFontStyle(): Promise<string> {
  const fonts = await localFonts();
  return fonts.map((url, index) => `@font-face{font-family:'Be Vietnam Export';font-weight:${[400, 500, 600][index]};src:url('${url}') format('truetype')}`).join("");
}
function resolved(value: string, context: CSSStyleDeclaration, overrides?: Record<string, string>) {
  for (let count = 0; count < 8 && value.includes("var("); count++)
    value = value.replace(/var\((--[\w-]+)(?:,\s*([^()]*))?\)/g, (_, key, fallback) => overrides?.[key] ?? (context.getPropertyValue(key).trim() || fallback || ""));
  return value.replace(/url\(["']?(?:[^)#]*\/)?#([^)'" ]+)["']?\)/g, "url(#$1)");
}
function colorKey(value: string): string | null {
  const text = value.trim().toLowerCase();
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const raw = hex[1].length === 3 ? hex[1].split("").map(char => char + char).join("") : hex[1];
    return `${parseInt(raw.slice(0, 2), 16)},${parseInt(raw.slice(2, 4), 16)},${parseInt(raw.slice(4, 6), 16)}`;
  }
  const rgb = text.match(/^rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)/);
  return rgb ? `${Number(rgb[1])},${Number(rgb[2])},${Number(rgb[3])}` : null;
}
function lines(text: string, length: number) {
  const output: string[] = []; let line = "";
  for (let word of text.split(/\s+/)) {
    while (word.length > length) {
      if (line) { output.push(line); line = ""; }
      output.push(word.slice(0, length)); word = word.slice(length);
    }
    if (line && `${line} ${word}`.length > length) { output.push(line); line = ""; }
    line += `${line ? " " : ""}${word}`;
  }
  if (line) output.push(line);
  return output;
}
export async function waitForChart(root: HTMLElement) {
  await document.fonts?.ready;
  if (root.closest(".mc-workspace")?.getAttribute("data-admin-motion") === "normal") {
    // Recharts Pie starts 400 ms later, then uses the workspace's 380 ms transition.
    await new Promise((resolve) => setTimeout(resolve, root.querySelector(".recharts-pie") ? 850 : 420));
  }
}
export type ChartCrop = {
  x: number;
  y: number;
  width: number;
  height: number;
  preserveBottomAxis?: { top: number; height: number };
};

/** Snapshot only Recharts' SVG, never UI controls or hidden full-data tables. */
export async function chartSvg(root: HTMLElement, metadata: ChartSnapshot, source?: SVGSVGElement, crop?: ChartCrop, paper = false, settle = true) {
  if (settle) await waitForChart(root);
  const original = source ?? root.querySelector<SVGSVGElement>("svg.recharts-surface, svg.mc-season-svg, svg[role=img]");
  if (!original) throw new Error("Chưa có biểu đồ để xuất.");
  const bounds = original.getBoundingClientRect();
  const viewBox = original.viewBox?.baseVal;
  const fullChartWidth = bounds.width || Number(original.getAttribute("width")) || viewBox?.width || 0;
  const fullChartHeight = bounds.height || Number(original.getAttribute("height")) || viewBox?.height || 0;
  const width = crop?.width ?? fullChartWidth;
  const axisExtraHeight = crop?.preserveBottomAxis?.height ?? 0;
  const height = (crop?.height ?? fullChartHeight) + axisExtraHeight;
  if (!(width > 0 && height > 0)) throw new Error("Kích thước biểu đồ chưa sẵn sàng.");

  // Measure any axis/label overflow beyond the SVG viewport so long Vietnamese labels are never clipped.
  let leftOverflow = 0;
  let rightOverflow = 0;
  let bottomOverflow = 0;
  if (bounds.width > 0 && bounds.height > 0) {
    for (const node of original.querySelectorAll("text")) {
      const rect = node.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0)) continue;
      if (rect.left < bounds.left) leftOverflow = Math.max(leftOverflow, bounds.left - rect.left);
      if (rect.right > bounds.right) rightOverflow = Math.max(rightOverflow, rect.right - bounds.right);
      if (!crop && rect.bottom > bounds.bottom) bottomOverflow = Math.max(bottomOverflow, rect.bottom - bounds.bottom);
    }
    leftOverflow = Math.min(140, Math.ceil(leftOverflow));
    rightOverflow = Math.min(140, Math.ceil(rightOverflow));
    bottomOverflow = Math.min(60, Math.ceil(bottomOverflow));
  }
  const padLeft = 24 + leftOverflow;
  const padRight = 24 + rightOverflow;
  const padBottom = 24 + bottomOverflow;

  const context = getComputedStyle(root.closest(".mc-workspace") || root);
  const cloned = original.cloneNode(true) as SVGSVGElement;
  const sources: Element[] = [original, ...original.querySelectorAll("*")];
  const copies: Element[] = [cloned, ...cloned.querySelectorAll("*")];
  const properties = ["fill", "stroke", "stroke-width", "stroke-dasharray", "opacity", "fill-opacity", "stroke-opacity", "font-size", "font-weight", "text-anchor", "dominant-baseline", "visibility"];
  const paperVars = paper ? { "--mc-surface": "#ffffff", "--mc-ink": "#264239", "--mc-muted": "#4e6660", "--mc-line": "#cbd8d3", "--mc-chart-grid": "#d7e3de" } : undefined;
  const inkKeys = new Set([context.getPropertyValue("--mc-ink"), context.getPropertyValue("--mc-muted")].map(colorKey).filter((item): item is string => !!item));
  const gridKeys = new Set([context.getPropertyValue("--mc-chart-grid"), context.getPropertyValue("--mc-line")].map(colorKey).filter((item): item is string => !!item));
  for (let index = 0; index < sources.length; index++) {
    const style = getComputedStyle(sources[index]); const target = copies[index];
    for (const property of properties) {
      const attr = sources[index].getAttribute(property) || "";
      const preferAttr = paper && attr.includes("--mc-surface");
      const value = resolved((preferAttr ? attr : style.getPropertyValue(property) || attr), context, paperVars);
      const isText = ["text", "tspan"].includes(target.localName);
      const key = colorKey(value);
      const printValue = paper && isText && property === "fill" ? "#264239"
        : paper && property === "stroke" && key && inkKeys.has(key) ? "#264239"
        : paper && property === "stroke" && key && gridKeys.has(key) ? "#cbd8d3"
        : value;
      if (printValue) {
        (target as SVGElement).style.setProperty(property, printValue);
        if (target.hasAttribute(property) && printValue !== value) target.setAttribute(property, printValue);
      }
    }
    for (const attribute of [...target.attributes]) {
      if (/^on/i.test(attribute.name) || ["tabindex", "aria-describedby"].includes(attribute.name) || (attribute.localName === "href" && !attribute.value.startsWith("#"))) target.removeAttribute(attribute.name);
      else if (attribute.value.includes("var(") || attribute.value.includes("url(")) target.setAttribute(attribute.name, resolved(attribute.value, context, paperVars));
    }
    (target as SVGElement).style.setProperty("font-family", "Be Vietnam Export, sans-serif");
  }
  cloned.querySelectorAll("script,foreignObject,image,.recharts-tooltip-cursor,.recharts-active-dot,.recharts-brush").forEach((node) => node.remove());
  if (paper && metadata.text) {
    for (const label of cloned.querySelectorAll<SVGElement>("text, tspan")) {
      if (!label.children.length && label.textContent) label.textContent = metadata.text(label.textContent);
    }
  }
  const svg = document.createElementNS(namespace, "svg");
  const fullWidth = Math.ceil(width + padLeft + padRight);
  const titleLines = paper ? [] : lines(metadata.title, Math.max(20, Math.floor(width / 10)));
  const captionLines = paper ? [] : lines(metadata.caption, Math.max(24, Math.floor(width / 7)));
  const annotations = paper ? [] : (metadata.annotations || []).flatMap((text) => lines(text, Math.max(24, Math.floor(width / 7))));
  const chartTop = paper ? 12 : 26 + titleLines.length * 26 + captionLines.length * 20 + 16;
  const fullHeight = Math.ceil(chartTop + height + (annotations.length ? 28 + annotations.length * 20 : 0) + padBottom);
  svg.setAttribute("width", String(fullWidth)); svg.setAttribute("height", String(fullHeight)); svg.setAttribute("viewBox", `0 0 ${fullWidth} ${fullHeight}`);
  const background = document.createElementNS(namespace, "rect"); background.setAttribute("width", "100%"); background.setAttribute("height", "100%");
  background.setAttribute("fill", paper ? "#ffffff" : context.getPropertyValue("--mc-surface").trim() || "#ffffff"); svg.append(background);
  const ink = context.getPropertyValue("--mc-ink").trim() || "#213a30";
  const muted = context.getPropertyValue("--mc-muted").trim() || "#61756a";
  function text(value: string, y: number, size: number, weight: string, color: string) {
    const node = document.createElementNS(namespace, "text"); node.setAttribute("x", String(padLeft)); node.setAttribute("y", String(y)); node.setAttribute("font-family", "Be Vietnam Export, sans-serif");
    node.setAttribute("font-size", String(size)); node.setAttribute("font-weight", weight); node.setAttribute("fill", color); node.textContent = value; svg.append(node);
  }
  titleLines.forEach((value, index) => text(value, 32 + index * 26, 20, "600", ink));
  captionLines.forEach((value, index) => text(value, 32 + titleLines.length * 26 + index * 20, 13, "400", muted));
  const dataHeight = crop?.height ?? fullChartHeight;
  cloned.setAttribute("x", String(padLeft)); cloned.setAttribute("y", String(chartTop)); cloned.setAttribute("width", String(width)); cloned.setAttribute("height", String(dataHeight));
  if (crop) {
    const view = original.viewBox?.baseVal;
    const vx = view?.x ?? 0, vy = view?.y ?? 0, vw = view?.width ?? 0, vh = view?.height ?? 0;
    const scaleX = vw > 0 ? vw / fullChartWidth : 1;
    const scaleY = vh > 0 ? vh / fullChartHeight : 1;
    const cropWidth = crop.width + leftOverflow + rightOverflow;
    const cropX = crop.x - leftOverflow;
    const axisClone = crop.preserveBottomAxis ? cloned.cloneNode(true) as SVGSVGElement : undefined;
    cloned.setAttribute("x", "24");
    cloned.setAttribute("width", String(cropWidth));
    cloned.setAttribute("viewBox", `${vx + cropX * scaleX} ${vy + crop.y * scaleY} ${cropWidth * scaleX} ${crop.height * scaleY}`);
    svg.append(cloned);
    if (axisClone && crop.preserveBottomAxis) {
      axisClone.setAttribute("x", "24");
      axisClone.setAttribute("y", String(chartTop + dataHeight));
      axisClone.setAttribute("width", String(cropWidth));
      axisClone.setAttribute("height", String(crop.preserveBottomAxis.height));
      axisClone.setAttribute("viewBox", `${vx + cropX * scaleX} ${vy + crop.preserveBottomAxis.top * scaleY} ${cropWidth * scaleX} ${crop.preserveBottomAxis.height * scaleY}`);
      svg.append(axisClone);
    }
  } else {
    cloned.setAttribute("overflow", "visible");
    svg.append(cloned);
  }
  annotations.forEach((value, index) => text(value, chartTop + height + 28 + index * 20, 13, "400", ink));
  // Embed local, licensed fonts so the SVG is portable and PNG preserves Vietnamese.
  const style = document.createElementNS(namespace, "style");
  style.textContent = await embeddedFontStyle();
  svg.prepend(style);
  return new XMLSerializer().serializeToString(svg);
}
export async function svgPng(svg: string): Promise<Blob> {
  const image = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error("Không thể dựng ảnh biểu đồ. Hãy thử định dạng SVG.")); image.src = url; });
    const scale = Math.min(2, 8192 / Math.max(image.naturalWidth, image.naturalHeight));
    if (!(scale > 0) || !image.naturalWidth || !image.naturalHeight) throw new Error("Kích thước ảnh không hợp lệ.");
    const canvas = document.createElement("canvas"); canvas.width = Math.ceil(image.naturalWidth * scale); canvas.height = Math.ceil(image.naturalHeight * scale);
    const context = canvas.getContext("2d"); if (!context) throw new Error("Trình duyệt không hỗ trợ xuất PNG.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob?.size ? resolve(blob) : reject(new Error("Không tạo được tệp PNG.")), "image/png"));
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result as ArrayBuffer); reader.onerror = reject; reader.readAsArrayBuffer(png); });
    const signature = new Uint8Array(bytes), dimensions = new DataView(bytes);
    if (signature.length < 24 || [137, 80, 78, 71, 13, 10, 26, 10].some((value, index) => signature[index] !== value) || dimensions.getUint32(16) !== canvas.width || dimensions.getUint32(20) !== canvas.height)
      throw new Error("Tệp PNG không hợp lệ hoặc thiếu nội dung.");
    return png;
  } finally { URL.revokeObjectURL(url); }
}
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob); const link = document.createElement("a");
  try { link.href = url; link.download = filename; document.body.append(link); link.click(); }
  finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 0); }
}
