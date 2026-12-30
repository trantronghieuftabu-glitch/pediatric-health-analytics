import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { backend, operator, prepareDom } from "./backendScenario";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shares ForecastJobContext and PdfContext across duplicate module instances (Vite HMR regression)", async () => {
  prepareDom();
  backend();

  const forecastModA = await import("../forecasting/ForecastJob");
  const pdfModA = await import("../reporting/PdfExport");

  vi.resetModules();
  const forecastModB = await import("../forecasting/ForecastJob");
  const pdfModB = await import("../reporting/PdfExport");

  // Confirm two separate ES module evaluations (as happens when Vite HMR mixes ?t=... and plain URLs)
  expect(forecastModA).not.toBe(forecastModB);
  expect(pdfModA).not.toBe(pdfModB);

  function ConsumerFromSecondModule() {
    const job = forecastModB.useForecastJob();
    const status = forecastModB.useForecastDataStatus(false);
    const workspace = pdfModB.usePdfWorkspace();
    return (
      <div>
        <span data-testid="job-running">{String(job.running)}</span>
        <span data-testid="status-loading">{String(status.loading)}</span>
        <span data-testid="pdf-title">{workspace?.title ?? "missing"}</span>
        <pdfModB.PdfWorkspaceButton inline />
      </div>
    );
  }

  render(
    <forecastModA.ForecastJobScope userId={operator.id} watch={false}>
      <pdfModA.PdfWorkspace title="Dự báo số ca bệnh" language="vi" permission="feature.forecast" operator={{ ...operator, role: "admin" as const }}>
        <ConsumerFromSecondModule />
      </pdfModA.PdfWorkspace>
    </forecastModA.ForecastJobScope>,
  );

  expect(screen.getByTestId("job-running")).toHaveTextContent("false");
  expect(screen.getByTestId("status-loading")).toHaveTextContent("false");
  expect(screen.getByTestId("pdf-title")).toHaveTextContent("Dự báo số ca bệnh");
  expect(screen.getByRole("button", { name: "Báo biểu tổng hợp" })).toBeVisible();
});

it("throws an explicit error when useForecastJob is called outside ForecastJobScope instead of faking data", async () => {
  const { useForecastJob } = await import("../forecasting/ForecastJob");
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

  function Orphan() {
    useForecastJob();
    return null;
  }

  expect(() => render(<Orphan />)).toThrow("ForecastJobContext is unavailable outside ForecastJobScope.");
  consoleError.mockRestore();
});
