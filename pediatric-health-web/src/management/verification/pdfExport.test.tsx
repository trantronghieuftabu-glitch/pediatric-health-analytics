import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PdfExportButton, PdfWorkspace } from "../reporting/PdfExport";
import { renderPdf } from "../reporting/pdfDocument";
import { gateway } from "../network/client";
import type { Operator } from "../security/authority";
import type { PdfOptions, PdfReport } from "../reporting/pdfTypes";
import { forecastEvaluationPresentation } from "../forecasting/forecastPresentation";
import { shapFeatureName, shapFeatureValue } from "../weather/shapPresentation";
import { TIER1_FEATURE_DEFINITIONS } from "../../app/components/weather-ai/tier1FeatureDefinitions";
import { exactDecimal } from "../reporting/pdfLabels";
import { printableReportColumns } from "../reporting/reportPresentation";
import { waitForChart } from "../reporting/chartExport";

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
  vi.restoreAllMocks();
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
