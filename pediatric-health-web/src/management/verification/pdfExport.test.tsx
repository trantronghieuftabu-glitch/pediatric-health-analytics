import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CSSProperties } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { PdfExportButton, PdfWorkspace } from "../reporting/PdfExport";
import { renderPdf } from "../reporting/pdfDocument";
import { gateway } from "../network/client";
import type { Operator } from "../security/authority";
import type { PdfOptions, PdfReport } from "../reporting/pdfTypes";
import { forecastEvaluationPresentation } from "../forecasting/forecastPresentation";
import { parentShapName, parentShapValue, shapFeatureName, shapFeatureValue } from "../weather/shapPresentation";
import type { ParentCountFactor } from "../../lib/parentCountApi";
import { isPdfIdentifierKey, pdfCategory, pdfChartText, pdfDate, pdfDiseaseName, pdfEstimatedCount, pdfLabel, pdfText, pdfValue } from "../reporting/pdfLabels";
import { TIER1_FEATURE_DEFINITIONS } from "../../app/components/weather-ai/tier1FeatureDefinitions";
import { exactDecimal } from "../reporting/pdfLabels";
import { printableReportColumns } from "../reporting/reportPresentation";
import { chartSvg, waitForChart } from "../reporting/chartExport";
import { planVerticalChartPanels } from "../reporting/PdfChartExport";
import { PackedBubble } from "../interface/PackedBubble";
import { weatherScopeFilters } from "../weather/WeatherStudio";
import type { CountResponse } from "../weather/countContract";
import { backend, countResult, mount, prepareDom, response } from "./backendScenario";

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

const user: Operator = { id: 7, username: "qa", full_name: null, role: "staff", is_active: true, permissions: ["feature.dashboard"] };
const options: PdfOptions = { landscape: false, scope: "all", first: 100, includeSummary: true, includeTable: true,
  includeFigures: false, institution: "", signature: false };
const base: PdfReport = { title: "Báo biểu", language: "vi", tables: [{ title: "Bảng", columns: ["Lượt"], total: 1001,
  page: [["0"], ["—"]], rows: async () => [] }] };

it("formats forecast error without clipping a negative score or substituting a zero denominator", () => {
  const baseEvaluation = { forecast_period: "2025-05", details: [],
    overall: { total_predicted: 5, total_actual: 2, total_error: 3, overall_accuracy_percent: -50 } };
  expect(forecastEvaluationPresentation(baseEvaluation, "en")).toMatchObject({ wape: "150%", accuracy: "-50%" });
  const zero = forecastEvaluationPresentation({ ...baseEvaluation,
    overall: { ...baseEvaluation.overall, total_actual: 0, total_error: 5, overall_accuracy_percent: null } }, "vi");
  expect(zero.wape).toMatch(/thực tế bằng 0/);
  expect(zero.accuracyText(null)).toBe("Không xác định");
  expect(zero.accuracyText(0)).toBe("0%");
});

it("uses the requested PDF locale for labels, disease names, periods and figures", () => {
  const name = "Viêm phổi - Pneumonia";
  expect(pdfDiseaseName(name, "vi")).toBe("Viêm phổi");
  expect(pdfDiseaseName(name, "en")).toBe("Pneumonia");
  expect(pdfDiseaseName("Viêm phổi", "en")).toBe("Viêm phổi (English name unavailable)");
  expect(pdfDiseaseName("Viêm phổi (English name unavailable)", "en")).toBe("Viêm phổi (English name unavailable)");
  expect(pdfDiseaseName("Viêm phổi", "en", undefined, { icdCode: "J18.9" })).toBe("J18.9 (English name unavailable)");
  expect(pdfDiseaseName("Viêm phổi", "en", undefined, { groupCode: "169" })).toBe("Group 169 (English name unavailable)");
  expect(pdfDiseaseName("J18.9 - Viêm phổi", "en")).toBe("J18.9 (English name unavailable)");
  expect(pdfDiseaseName("Viêm phổi", "en", "Pneumonia")).toBe("Pneumonia");
  expect(pdfDiseaseName("Viêm não Virut - Viral encephalitis", "en")).toBe("Viral encephalitis");
  expect(pdfDiseaseName("Hen - Asthma", "vi")).toBe("Hen");
  expect(pdfDiseaseName("Suy tim - Heart failure", "en")).toBe("Heart failure");
  expect(pdfDiseaseName("J00 - Acute nasopharyngitis", "en")).toBe("J00 - Acute nasopharyngitis");
  expect(pdfLabel("Nhóm bệnh / Disease group", "en")).toBe("Disease group");
  expect(pdfDate("2025-05", "vi")).toBe("05/2025");
  expect(pdfDate("2025-05", "en")).toBe("May 2025");
  expect(pdfDate("2024-02-29", "vi")).toBe("29/02/2024");
  expect(pdfCategory("Mùa mưa · 1-5 tuổi", "en")).toBe("Rainy season · 1–5 years");
  expect(pdfCategory("6-12 tháng", "en")).toBe("6–12 months");
  expect(pdfValue(null, "case_count", "en")).toBe("—");
  expect(pdfValue(0, "case_count", "vi")).toBe("0");
  expect(pdfValue(1250.5, "case_count", "vi")).toBe("1.250,5");
  expect(pdfValue(-0.002, "change_percent", "en")).toBe(">-0.01%");
  expect(pdfValue(2025, "year", "en")).toBe("2025");
  expect(pdfChartText("en", [["Viêm phổi", "Pneumonia"]])("Viêm ph…")).toBe("Pneumon…");
  expect(pdfChartText("en", [["Pneumonia", "Pneumonia · Jan 2025"], ["Pneumonia", "Pneumonia · Feb 2025"]])("Pneumonia"))
    .toBe("Pneumonia");
  expect(pdfText("en", "rows", { shown: "10", total: "20" })).toBe("10 / 20 rows");
});

it("reads parent SHAP input values in either language without changing the contribution", () => {
  const factor: ParentCountFactor = {
    factor_id: "humidity", display_name: "Độ ẩm", display_value: "Trung bình hôm nay / 3 ngày / 7 ngày: 78.6 / 79.1 / 81.4 %",
    direction: "DOWN", group: "WEATHER", contribution_log_expected_count: -0.001285,
  };
  expect(parentShapName(factor, "en")).toBe("Humidity");
  expect(parentShapValue(factor, "en")).toBe("Mean for reference day / 3 days / 7 days: 78.6 / 79.1 / 81.4 %");
  expect(parentShapValue(factor, "vi")).toContain("78,6 / 79,1 / 81,4 %");
  expect(factor.contribution_log_expected_count).toBe(-0.001285);
});

it("names all 45 known SHAP factors in both languages and preserves signed values", () => {
  const features = Object.keys(TIER1_FEATURE_DEFINITIONS);
  expect(features).toHaveLength(45);
  for (const language of ["vi", "en"] as const) {
    const titles = features.map(key => shapFeatureName(key, language));
    expect(new Set(titles).size).toBe(45);
    expect(titles.every(value => value.length > 0 && !value.includes("_") && !value.includes("undefined"))).toBe(true);
  }
  expect(shapFeatureValue("humidity_mean_7d", 71.255, "vi")).toBe("71,255 %");
  expect(shapFeatureValue("rain_day_current", 0, "en")).toBe("No rain recorded");
  expect(exactDecimal(-1.234567e-8, "vi")).toBe("-1,234567e-8");
  expect(printableReportColumns(["case_count", "dataset_version_id", "forecast_period", "model_sha256"]))
    .toEqual(["case_count", "forecast_period"]);
});

it("waits for the pie delay and transition before capturing an animated chart", async () => {
  const { container } = render(<div className="mc-workspace" data-admin-motion="normal">
    <svg><g className="recharts-pie" /></svg>
  </div>);
  vi.useFakeTimers();
  try {
    let ready = false;
    const pending = waitForChart(container.firstElementChild as HTMLElement).then(() => { ready = true; });
    await vi.advanceTimersByTimeAsync(780);
    expect(ready).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    await pending;
    expect(ready).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

const originalShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const [name, descriptor] of [["showModal", originalShow], ["close", originalClose]] as const) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  }
});

it("rejects a large table before loading fonts or querying for rows", async () => {
  const load = vi.fn(async () => []);
  const fetcher = vi.spyOn(globalThis, "fetch");
  const report = { ...base, tables: [{ ...base.tables![0], rows: load }] };
  await expect(renderPdf(report, options, new AbortController().signal)).rejects.toThrow("vượt giới hạn");
  expect(load).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});

function nativeDialog() {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true,
    value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true,
    value: function (this: HTMLDialogElement) { this.open = false; } });
}

it("revalidates live permissions before computing or downloading an export", async () => {
  nativeDialog();
  const send = vi.spyOn(gateway, "send").mockResolvedValue({ ...user, permissions: [] });
  const rows = vi.fn(async () => [["0"]]);
  render(<PdfWorkspace title="Tổng quan" language="vi" permission="feature.dashboard" operator={user}>
    <PdfExportButton capture={() => ({ identity: ["current"], report: { ...base, tables: [{ ...base.tables![0], rows }] } })} />
  </PdfWorkspace>);
  fireEvent.click(screen.getByRole("button", { name: "PDF" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Tải PDF" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("không còn quyền");
  expect(send).toHaveBeenCalledWith("/api/auth/me", expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(rows).not.toHaveBeenCalled();
});

it("blocks generation when the data scope changes while access is being checked", async () => {
  nativeDialog();
  let grant!: (value: unknown) => void;
  const pending = new Promise(resolve => { grant = resolve; });
  vi.spyOn(gateway, "send").mockImplementation(() => pending as Promise<never>);
  let scope = "2025-04";
  const rows = vi.fn(async () => [["0"]]);
  const report = { ...base, tables: [{ ...base.tables![0], total: 1, rows }] };
  render(<PdfWorkspace title="Tổng quan" language="vi" permission="feature.dashboard" operator={user}>
    <PdfExportButton capture={() => ({ identity: [scope], report })} />
  </PdfWorkspace>);
  fireEvent.click(screen.getByRole("button", { name: "PDF" }));
  const button = within(await screen.findByRole("dialog")).getByRole("button", { name: "Tải PDF" });
  fireEvent.click(button);
  await waitFor(() => expect(button).toBeDisabled());
  scope = "2025-05";
  grant(user);
  expect(await screen.findByRole("alert")).toHaveTextContent("Phạm vi đã thay đổi");
  expect(rows).not.toHaveBeenCalled();
});

it("formats estimated encounter counts at UI precision without rounding tiny positive values to zero", () => {
  expect(pdfEstimatedCount(0, "vi")).toBe("0");
  expect(pdfEstimatedCount(0, "en")).toBe("0");
  expect(pdfEstimatedCount(0.0002, "vi")).toBe("<0,001");
  expect(pdfEstimatedCount(0.0002, "en")).toBe("<0.001");
  expect(pdfEstimatedCount(0.004, "vi")).toBe("0,004");
  expect(pdfEstimatedCount(0.004, "en")).toBe("0.004");
  expect(pdfEstimatedCount(2.71828, "vi")).toBe("2,718");
  expect(pdfEstimatedCount(2.71828, "en")).toBe("2.718");
  expect(isPdfIdentifierKey("year")).toBe(true);
  expect(isPdfIdentifierKey("month")).toBe(true);
  expect(isPdfIdentifierKey("publication_year")).toBe(true);
  expect(isPdfIdentifierKey("icd_code")).toBe(true);
  expect(isPdfIdentifierKey("rank")).toBe(true);
  expect(isPdfIdentifierKey("display_order")).toBe(true);
  expect(isPdfIdentifierKey("case_count")).toBe(false);
  expect(isPdfIdentifierKey("observed_months")).toBe(false);
});

it("builds Weather AI PDF filters strictly from executed response metadata without raw GPS", () => {
  const executed = {
    ...countResult(),
    preview_mode: "PARENT_ELIGIBLE",
    weather_context_provenance: {
      weather_input: "REALTIME_FORECAST",
      weather_context_source: "forecast_runtime",
      latitude: 10.7769,
      longitude: 106.7009,
      province_name: "Thành phố Hồ Chí Minh",
    },
  } as CountResponse;
  const viFilters = weatherScopeFilters(executed, "vi");
  const enFilters = weatherScopeFilters(executed, "en");
  expect(viFilters.map(item => item.label)).toEqual([
    "Ngày tham chiếu", "Nhóm tuổi", "Giới tính", "Chế độ dự đoán", "Địa phương", "Nguồn thời tiết",
  ]);
  expect(viFilters.map(item => item.value)).toEqual([
    "2026-11-11", "1-5 tuổi", "Nam", "Được phép hiển thị cho phụ huynh", "Thành phố Hồ Chí Minh", "Thời tiết dự báo trực tuyến",
  ]);
  expect(enFilters.map(item => item.label)).toEqual([
    "Reference date", "Age group", "Sex", "Prediction mode", "Locality", "Weather source",
  ]);
  expect(JSON.stringify(viFilters)).not.toContain("10.7769");
  expect(JSON.stringify(enFilters)).not.toContain("106.7009");
});

it("exports Packed Bubble SVGs and converts dark-theme tokens cleanly for print", async () => {
  vi.stubGlobal("fetch", vi.fn((url: string) => localFontFetch(url)));
  const { container } = render(
    <div className="mc-workspace" data-admin-theme="midnight" style={{
      "--mc-surface": "#101d2c", "--mc-ink": "#e6eff5", "--mc-muted": "#9cb2c3",
      "--mc-line": "#2b3e52", "--mc-chart-grid": "#233648", "--mc-chart-series-1": "#008c87",
    } as CSSProperties}>
      <PackedBubble
        records={[{ label: "Viêm phổi - Pneumonia", case_count: 120 }, { label: "Hen - Asthma", case_count: 45 }]}
        field="case_count" title="Phân bố theo mùa" color={() => "var(--mc-chart-series-1)"}
        displayLabel={label => label}
      />
      <svg className="recharts-surface" width="320" height="160">
        <line x1="160" y1="0" x2="160" y2="160" stroke="rgb(156, 178, 195)" />
      </svg>
    </div>,
  );
  const bubbleSvg = container.querySelector(".mc-packed-bubble svg");
  expect(bubbleSvg).toHaveAttribute("role", "img");
  const exportedBubble = await chartSvg(container.firstElementChild as HTMLElement, { title: "Phân bố", caption: "" }, bubbleSvg as SVGSVGElement, undefined, true, false);
  expect(exportedBubble).toContain("@font-face");
  expect(exportedBubble).toContain("#ffffff");
  expect(exportedBubble).not.toContain("#101d2c");
  expect(exportedBubble).toContain("#264239");

  const rechartsSvg = container.querySelector("svg.recharts-surface") as SVGSVGElement;
  const exportedDarkLine = await chartSvg(container.firstElementChild as HTMLElement, { title: "SHAP", caption: "" }, rechartsSvg, undefined, true, false);
  expect(exportedDarkLine).toContain("#264239");
  expect(exportedDarkLine).not.toContain("rgb(156, 178, 195)");
});

it("defaults ReportBuilder PDF to all rows (with limit alert when over max) and direct tables to current page", async () => {
  nativeDialog();
  const manyRows = Array.from({ length: 30 }, (_, index) => [`Row ${index + 1}`, String(index + 1)]);
  const reportAll: PdfReport = {
    title: "Báo cáo đầy đủ", language: "vi", kind: "summary", defaultScope: "all",
    tables: [{ title: "Bảng", columns: ["Nhóm", "Lượt"], total: 30, page: manyRows.slice(0, 20), rows: async limit => manyRows.slice(0, limit) }],
  };
  const directTable: PdfReport = {
    title: "Bảng trực tiếp", language: "vi", kind: "table", defaultScope: "page",
    tables: [{ title: "Bảng", columns: ["Nhóm", "Lượt"], total: 30, page: manyRows.slice(0, 20), rows: async limit => manyRows.slice(0, limit) }],
  };
  const overLimit: PdfReport = {
    title: "Bảng quá lớn", language: "vi", kind: "summary", defaultScope: "all",
    tables: [{ title: "Bảng", columns: ["Nhóm", "Lượt"], total: 1200, page: manyRows.slice(0, 20), rows: async limit => manyRows.slice(0, limit) }],
  };
  render(<PdfWorkspace title="Báo cáo" language="vi" permission="feature.reports" operator={{ ...user, permissions: ["feature.reports"] }}>
    <PdfExportButton label="Report PDF" capture={() => ({ identity: ["r1"], report: reportAll })} />
    <PdfExportButton label="Table PDF" capture={() => ({ identity: ["t1"], report: directTable })} />
    <PdfExportButton label="Over PDF" capture={() => ({ identity: ["o1"], report: overLimit })} />
  </PdfWorkspace>);

  fireEvent.click(screen.getByRole("button", { name: "Report PDF" }));
  let dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByLabelText("Phạm vi xuất bảng")).toHaveValue("all");
  fireEvent.click(within(dialog).getByRole("button", { name: "Đóng" }));

  fireEvent.click(screen.getByRole("button", { name: "Table PDF" }));
  dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByLabelText("Phạm vi xuất bảng")).toHaveValue("page");
  fireEvent.click(within(dialog).getByRole("button", { name: "Đóng" }));

  fireEvent.click(screen.getByRole("button", { name: "Over PDF" }));
  dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByLabelText("Phạm vi xuất bảng")).toHaveValue("all");
  expect(within(dialog).getByRole("alert")).toHaveTextContent(/vượt giới hạn 1\.000 dòng/);
});

it("paginates long chart legends on A4 landscape without producing invalid image dimensions", async () => {
  vi.stubGlobal("fetch", vi.fn((url: string) => localFontFetch(url)));
  const tinyPng = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAI0lEQVR4nGP8//8/AymAiSTVDKMaiANMRKqDg1ENxACSQwkAVW0DHeN02ZEAAAAASUVORK5CYII="), char => char.charCodeAt(0));
  const pngBlob = Object.assign(new Blob([tinyPng], { type: "image/png" }), {
    arrayBuffer: async () => tinyPng.buffer.slice(tinyPng.byteOffset, tinyPng.byteOffset + tinyPng.byteLength),
  });
  const report: PdfReport = {
    title: "Long legend landscape test", language: "en", kind: "chart",
    figures: [{
      title: "Distribution", description: "Unit: encounters",
      legend: Array.from({ length: 28 }, (_, index) => ({ label: `Disease group ${index + 1} with a long descriptive label · ${index * 10}`, color: "#008c87" })),
      images: async () => [pngBlob],
    }],
    tables: [{
      title: "Table with identifier and numeric columns",
      columns: ["Year", "Month", "ICD", "Encounters"],
      numeric: [3],
      page: [["2025", "4", "J18.9", "120"]],
    }],
  };
  const blob = await renderPdf(report, { ...options, landscape: true, includeFigures: true, includeTable: true }, new AbortController().signal);
  expect(blob.size).toBeGreaterThan(2000);
});

it("restores Source and For parents columns in ReferenceDesk linked documents PDF without exposing internal IDs", async () => {
  prepareDom();
  backend();
  mount("medical-knowledge", "vi");
  fireEvent.click(await screen.findByRole("button", { name: "Tài liệu" }, { timeout: 3000 }));
  const modal = await screen.findByRole("dialog", { name: "Tài liệu của chủ đề" });
  const table = await within(modal).findByRole("table", { name: "Tài liệu đã liên kết" });
  expect(table).toHaveTextContent("WHO");
  expect(table).toHaveTextContent("Đang hiển thị");
  const pdfButton = within(modal).getByRole("button", { name: "PDF" });
  fireEvent.click(pdfButton);
  const exportDialog = await screen.findByRole("dialog", { name: "Xuất báo biểu" });
  expect(exportDialog).toHaveTextContent("Tài liệu đã liên kết");
  // Preview/download verification ensures rendered table includes Source and For parents without raw source_id=22.
  const originalSend = gateway.send.bind(gateway);
  vi.spyOn(gateway, "send").mockImplementation((path, init) => originalSend(path, init));
  const renderSpy = vi.spyOn(await import("../reporting/pdfDocument"), "renderPdf").mockResolvedValue(new Blob(["%PDF-1.4"]));
  fireEvent.click(within(exportDialog).getByRole("button", { name: "Xem trước PDF" }));
  await waitFor(() => expect(renderSpy).toHaveBeenCalled());
  const exportedReport = renderSpy.mock.calls[0][0];
  const exportedTable = exportedReport.tables![0];
  expect(exportedTable.columns).toContain("Nguồn");
  expect(exportedTable.columns).toContain("Đối với phụ huynh");
  expect(exportedTable.page[0]).toContain("WHO");
  expect(exportedTable.page[0]).toContain("Đang hiển thị");
  expect(exportedTable.page[0]).not.toContain("22");
});

it("keeps all 12 configured SHAP factors in WeatherStudio chart and PDF export", async () => {
  prepareDom();
  const payload = countResult();
  payload.results[0].estimated_count_h14 = 0.0002;
  payload.results[0].explanation.estimated_count_h14 = 0.0002;
  payload.results[0].explanation.raw_log_count = Math.log(0.0002);
  payload.results[0].explanation.base_raw_log_count = Math.log(0.0002);
  payload.results[0].explanation.factors = Object.keys(TIER1_FEATURE_DEFINITIONS).map((name, index) => ({
    feature_name: name,
    feature_value: index + 1,
    contribution_raw_log_count: index < 12 ? (index % 2 === 0 ? 0.1 - index * 0.005 : -(0.1 - index * 0.005)) : 0,
    direction: index < 12 ? (index % 2 === 0 ? "UP" : "DOWN") : "NEUTRAL",
  }));
  payload.results[0].explanation.raw_log_count = payload.results[0].explanation.base_raw_log_count +
    payload.results[0].explanation.factors.reduce((sum, item) => sum + item.contribution_raw_log_count, 0);
  payload.results[0].estimated_count_h14 = Math.exp(payload.results[0].explanation.raw_log_count);
  payload.results[0].explanation.estimated_count_h14 = payload.results[0].estimated_count_h14;
  backend((url, req) => url.pathname === "/api/weather-ai/count/preview" && req.method === "POST" ? response(payload) : undefined);
  mount("weather-risk", "vi");
  fireEvent.change(await screen.findByLabelText("Vĩ độ", undefined, { timeout: 3000 }), { target: { value: "10.77" } });
  fireEvent.change(screen.getByLabelText("Kinh độ"), { target: { value: "106.7" } });
  fireEvent.click(screen.getByRole("button", { name: "Dự đoán" }));
  await screen.findByRole("table", { name: "Xếp hạng nhóm bệnh" });
  const exportButtons = screen.getAllByRole("button", { name: "Xuất biểu đồ" });
  const renderSpy = vi.spyOn(await import("../reporting/pdfDocument"), "renderPdf").mockResolvedValue(new Blob(["%PDF-1.4"]));
  fireEvent.click(exportButtons[0]);
  const exportDialog = await screen.findByRole("dialog", { name: "Xuất báo biểu" });
  fireEvent.click(within(exportDialog).getByRole("button", { name: "Xem trước PDF" }));
  await waitFor(() => expect(renderSpy).toHaveBeenCalled());
  const shapReport = renderSpy.mock.calls[0][0];
  expect(shapReport.tables![0].page).toHaveLength(12);
  expect(shapReport.filters!.map(item => item.label)).toEqual(expect.arrayContaining([
    "Nhóm bệnh", "Ngày tham chiếu", "Nhóm tuổi", "Giới tính", "Chế độ dự đoán", "Nguồn thời tiết",
  ]));
  expect(JSON.stringify(shapReport.filters)).not.toContain("10.77");
});

it("places Summary report inline inside SeasonStudy scope without reading dialog fields as screen filters", async () => {
  prepareDom();
  backend();
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    return (this.matches("[data-pdf-metric], [data-pdf-metrics] > div, label") ? [new DOMRect(0, 0, 120, 40)] : []) as unknown as DOMRectList;
  });
  mount("seasonal", "vi");
  const filter = await screen.findByRole("region", { name: "Bộ lọc phân tích" }, { timeout: 3000 });
  await screen.findByRole("region", { name: "Tổng lượt và tỷ trọng theo mùa" });
  const actions = within(filter.querySelector(".mc-analysis-filter-actions")!).getAllByRole("button");
  expect(actions.map(button => button.textContent)).toEqual(["Đặt lại mặc định", "Làm mới số liệu", "Báo biểu tổng hợp"]);
  expect(document.querySelector(".mc-pdf-workspace-actions")).toBeNull();
  const renderSpy = vi.spyOn(await import("../reporting/pdfDocument"), "renderPdf").mockResolvedValue(new Blob(["%PDF-1.4"]));
  fireEvent.click(actions[2]);
  const exportDialog = await screen.findByRole("dialog", { name: "Xuất báo biểu" });
  fireEvent.click(within(exportDialog).getByRole("button", { name: "Xem trước PDF" }));
  await waitFor(() => expect(renderSpy).toHaveBeenCalled());
  const exported = renderSpy.mock.calls[0][0];
  expect(exported.filters?.some(item => item.label === "Khổ giấy")).toBe(false);
});

it("keeps wide desktop charts as one full-width panel and splits only genuinely tall charts along row boundaries with bottom X-axis", async () => {
  vi.stubGlobal("fetch", vi.fn((url: string) => localFontFetch(url)));
  const { container } = render(
    <div className="mc-workspace">
      <svg className="recharts-surface" width="1520" height="576" viewBox="0 0 1520 576">
        <g className="recharts-yAxis">
          {Array.from({ length: 10 }, (_, i) => (
            <g key={i} className="recharts-cartesian-axis-tick"><text x="210" y={40 + i * 50}>Bệnh {i + 1}</text></g>
          ))}
        </g>
        <g className="recharts-xAxis"><text x="800" y="560">500</text></g>
      </svg>
    </div>,
  );
  const wideSvg = container.querySelector("svg.recharts-surface") as SVGSVGElement;
  // Wide desktop chart (1520 x 576, wider than 1320px) MUST NOT be sliced horizontally into 2 panels!
  expect(planVerticalChartPanels(wideSvg, 1520, 576)).toEqual([{ y: 0, height: 576 }]);
  const fullSvg = await chartSvg(container.firstElementChild as HTMLElement, { title: "So sánh dự đoán", caption: "" }, wideSvg, undefined, true, false);
  expect(fullSvg).toContain('overflow="visible"');

  // Genuinely tall horizontal bar chart (900 x 1560 with 30 rows + bottom X-axis) splits cleanly along row midpoints and repeats the bottom X-axis
  const { container: tallContainer } = render(
    <div className="mc-workspace">
      <svg className="recharts-surface" width="900" height="1560" viewBox="0 0 900 1560">
        <g className="recharts-yAxis">
          {Array.from({ length: 30 }, (_, i) => (
            <g key={i} className="recharts-cartesian-axis-tick" data-row={i}><text x="210" y={30 + i * 50}>Row {i + 1}</text></g>
          ))}
        </g>
        <g className="recharts-xAxis"><text x="450" y="1540">1.000</text></g>
      </svg>
    </div>,
  );
  const tallSvg = tallContainer.querySelector("svg.recharts-surface") as SVGSVGElement;
  vi.spyOn(tallSvg, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 900, 1560));
  const xAxis = tallSvg.querySelector(".recharts-xAxis")!;
  vi.spyOn(xAxis, "getBoundingClientRect").mockReturnValue(new DOMRect(200, 1520, 680, 36));
  tallSvg.querySelectorAll(".recharts-yAxis .recharts-cartesian-axis-tick").forEach((node, index) => {
    vi.spyOn(node, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 16 + index * 50, 200, 28));
  });
  const panels = planVerticalChartPanels(tallSvg, 900, 1560);
  expect(panels).toHaveLength(2);
  expect(panels[0].y).toBe(0);
  expect(panels[0].preserveBottomAxis).toEqual({ top: 1516, height: 44 });
  expect(panels[1].y).toBe(panels[0].height);
  expect(panels[1].y + panels[1].height).toBe(1560);
  expect(panels[1].preserveBottomAxis).toBeUndefined();

  // Rendered first vertical panel contains BOTH the data slice and the preserved bottom X-axis viewBox
  const panel1Svg = await chartSvg(
    tallContainer.firstElementChild as HTMLElement,
    { title: "Tall", caption: "" },
    tallSvg,
    { x: 0, y: panels[0].y, width: 900, height: panels[0].height, preserveBottomAxis: panels[0].preserveBottomAxis },
    true,
    false,
  );
  expect(panel1Svg).toContain(`viewBox="0 1516 900 44"`);
});
