export type ChartSnapshot = { title: string; caption: string; annotations?: string[] };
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
function resolved(value: string, context: CSSStyleDeclaration) {
  for (let count = 0; count < 8 && value.includes("var("); count++)
    value = value.replace(/var\((--[\w-]+)(?:,\s*([^()]*))?\)/g, (_, key, fallback) => context.getPropertyValue(key).trim() || fallback || "");
  return value.replace(/url\(["']?(?:[^)#]*\/)?#([^)'" ]+)["']?\)/g, "url(#$1)");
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
/** Snapshot only Recharts' SVG, never UI controls or hidden full-data tables. */
export async function chartSvg(root: HTMLElement, metadata: ChartSnapshot, source?: SVGSVGElement, crop?: { x: number; y: number; width: number; height: number }, paper = false, settle = true) {
  if (settle) await waitForChart(root);
  const original = source ?? root.querySelector<SVGSVGElement>("svg.recharts-surface");
  if (!original) throw new Error("Chưa có biểu đồ để xuất.");
  const bounds = original.getBoundingClientRect();
  const fullChartWidth = bounds.width || Number(original.getAttribute("width"));
  const fullChartHeight = bounds.height || Number(original.getAttribute("height"));
  const width = crop?.width ?? fullChartWidth;
  const height = crop?.height ?? fullChartHeight;
  if (!(width > 0 && height > 0)) throw new Error("Kích thước biểu đồ chưa sẵn sàng.");
  const context = getComputedStyle(root.closest(".mc-workspace") || root);
  const cloned = original.cloneNode(true) as SVGSVGElement;
  const sources: Element[] = [original, ...original.querySelectorAll("*")];
  const copies: Element[] = [cloned, ...cloned.querySelectorAll("*")];
  const properties = ["fill", "stroke", "stroke-width", "stroke-dasharray", "opacity", "fill-opacity", "stroke-opacity", "font-size", "font-weight", "text-anchor", "dominant-baseline", "visibility"];
  const themeInk = context.getPropertyValue("--mc-ink").trim();
  const themeMuted = context.getPropertyValue("--mc-muted").trim();
  for (let index = 0; index < sources.length; index++) {
    const style = getComputedStyle(sources[index]); const target = copies[index];
    for (const property of properties) {
      const value = resolved(style.getPropertyValue(property) || sources[index].getAttribute(property) || "", context);
      const isText = ["text", "tspan"].includes(target.localName);
      const printValue = paper && (isText && property === "fill" || (property === "stroke" && [themeInk, themeMuted].includes(value))) ? "#264239" : value;
      if (printValue) (target as SVGElement).style.setProperty(property, printValue);
    }
    for (const attribute of [...target.attributes]) {
      if (/^on/i.test(attribute.name) || ["tabindex", "aria-describedby"].includes(attribute.name) || (attribute.localName === "href" && !attribute.value.startsWith("#"))) target.removeAttribute(attribute.name);
      else if (attribute.value.includes("var(") || attribute.value.includes("url(")) target.setAttribute(attribute.name, resolved(attribute.value, context));
    }
    (target as SVGElement).style.setProperty("font-family", "Be Vietnam Export, sans-serif");
  }
  cloned.querySelectorAll("script,foreignObject,image,.recharts-tooltip-cursor,.recharts-active-dot,.recharts-brush").forEach((node) => node.remove());
  const svg = document.createElementNS(namespace, "svg");
  const fullWidth = Math.ceil(width + 48);
  const titleLines = paper ? [] : lines(metadata.title, Math.max(20, Math.floor(width / 10)));
  const captionLines = paper ? [] : lines(metadata.caption, Math.max(24, Math.floor(width / 7)));
  const annotations = paper ? [] : (metadata.annotations || []).flatMap((text) => lines(text, Math.max(24, Math.floor(width / 7))));
  const chartTop = paper ? 12 : 26 + titleLines.length * 26 + captionLines.length * 20 + 16;
  const fullHeight = Math.ceil(chartTop + height + (annotations.length ? 28 + annotations.length * 20 : 0) + 24);
  svg.setAttribute("width", String(fullWidth)); svg.setAttribute("height", String(fullHeight)); svg.setAttribute("viewBox", `0 0 ${fullWidth} ${fullHeight}`);
  const background = document.createElementNS(namespace, "rect"); background.setAttribute("width", "100%"); background.setAttribute("height", "100%");
  background.setAttribute("fill", paper ? "#ffffff" : context.getPropertyValue("--mc-surface").trim() || "#ffffff"); svg.append(background);
  const ink = context.getPropertyValue("--mc-ink").trim() || "#213a30";
  const muted = context.getPropertyValue("--mc-muted").trim() || "#61756a";
  function text(value: string, y: number, size: number, weight: string, color: string) {
    const node = document.createElementNS(namespace, "text"); node.setAttribute("x", "24"); node.setAttribute("y", String(y)); node.setAttribute("font-family", "Be Vietnam Export, sans-serif");
    node.setAttribute("font-size", String(size)); node.setAttribute("font-weight", weight); node.setAttribute("fill", color); node.textContent = value; svg.append(node);
  }
  titleLines.forEach((value, index) => text(value, 32 + index * 26, 20, "600", ink));
  captionLines.forEach((value, index) => text(value, 32 + titleLines.length * 26 + index * 20, 13, "400", muted));
  cloned.setAttribute("x", "24"); cloned.setAttribute("y", String(chartTop)); cloned.setAttribute("width", String(width)); cloned.setAttribute("height", String(height));
  if (crop) {
    const view = original.viewBox.baseVal;
    const scaleX = view.width > 0 ? view.width / fullChartWidth : 1;
    const scaleY = view.height > 0 ? view.height / fullChartHeight : 1;
    cloned.setAttribute("viewBox", `${view.x + crop.x * scaleX} ${view.y + crop.y * scaleY} ${crop.width * scaleX} ${crop.height * scaleY}`);
  }
  svg.append(cloned);
  annotations.forEach((value, index) => text(value, chartTop + height + 28 + index * 20, 13, "400", ink));
  // Embed local, licensed fonts so the SVG is portable and PNG preserves Vietnamese.
  const fonts = await localFonts();
  const style = document.createElementNS(namespace, "style");
  style.textContent = fonts.map((url, index) => `@font-face{font-family:'Be Vietnam Export';font-weight:${[400, 500, 600][index]};src:url('${url}') format('truetype')}`).join("");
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
