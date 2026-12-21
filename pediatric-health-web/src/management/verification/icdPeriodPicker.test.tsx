import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { backend, mount, operator, pickManualPeriod, prepareDom, response, selectIcdCodes } from "./backendScenario";
import { icdOptions, icdOverview, icdResult } from "./diseaseScenario";
import { diseasePeriods, type DiseaseAnalysis, type DiseaseView } from "../analytics/diseases/diseaseApi";

const views: DiseaseView[] = ["seasonal", "age", "monthly", "gender", "trend", "areas"];
// Exact API coverage fixture deliberately contains a gap and periods outside Top-5 rows.
const coverage = ["2021-01", "2025-01", "2025-03", "2025-04"];
beforeAll(async () => { await import("../analytics/diseases/DiseaseStudy"); });
beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function api(extra?: Parameters<typeof backend>[0]) {
  return backend((url, request) => {
    const override = extra?.(url, request); if (override) return override;
    if (url.pathname === "/api/analytics/diseases/options") return response({ ...icdOptions, first_period: coverage[0], last_period: coverage.at(-1), period_count: coverage.length });
    const view = url.pathname.match(/^\/api\/analytics\/diseases\/(seasonal|age|monthly|gender|trend|areas)$/)?.[1] as DiseaseView | undefined;
    if (!view) return undefined;
    const result: DiseaseAnalysis = url.searchParams.has("codes") ? icdResult(view, url.searchParams.getAll("codes")) : icdOverview(view);
    result.observed_periods = coverage;
    if (url.searchParams.get("from_period") === "2025-01" && url.searchParams.get("to_period") === "2025-01") {
      result.rows = result.rows.filter((_, index) => index % 2 === 0);
      result.diseases = result.diseases.map(disease => ({ ...disease, encounters: 1 }));
      result.total_encounters = result.rows.length;
      result.observed_periods = ["2025-01"];
      if (result.scope_summary) result.scope_summary = { ...result.scope_summary, total_encounters: 8 };
    }
    return response(result);
  });
}
function menu(label: string) {
  fireEvent.click(screen.getByRole("button", { name: label }));
  return screen.getByRole("dialog", { name: `${label} · Chọn kỳ` });
}
function choose(label: string, name: string) { fireEvent.click(within(menu(label)).getByRole("option", { name })); }

it.each(views)("%s reuses the picker, exact source periods and original filter contract without changing overview totals", async view => {
  const calls = api(); mount("icd-" + view);
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("10");
  expect(screen.getByTestId("icd-scope-total")).toHaveTextContent("12");
  expect(screen.getByLabelText("Số bệnh hiển thị")).toHaveValue("5");
  expect(screen.getByLabelText("Số bệnh hiển thị")).toBeEnabled();
  for (const label of ["Từ kỳ", "Đến kỳ"]) expect(screen.getByRole("button", { name: label })).toHaveTextContent("Tất cả kỳ");
  await waitFor(() => expect(screen.getByRole("button", { name: "Từ kỳ" })).not.toHaveAttribute("aria-busy", "true"));
  const popup = menu("Từ kỳ");
  expect(within(popup).getAllByRole("option").map(option => option.textContent)).toEqual(["Tất cả kỳ", "04/2025", "03/2025", "01/2025", "01/2021"]);
  expect(within(popup).queryByRole("option", { name: "02/2025" })).toBeNull();
  fireEvent.change(within(popup).getByRole("searchbox"), { target: { value: "2021" } });
  expect(within(popup).getAllByRole("option")).toHaveLength(1);
  fireEvent.change(within(popup).getByRole("searchbox"), { target: { value: "01/2025" } });
  fireEvent.click(within(popup).getByRole("option", { name: "01/2025" }));
  choose("Đến kỳ", "01/2025");
  await waitFor(() => expect(screen.getByTestId("icd-total")).toHaveTextContent("5"));
  expect(screen.getByTestId("icd-scope-total")).toHaveTextContent("8");
  const filtered = calls.mock.calls.filter(([url]) => {
    const u = new URL(String(url), "http://localhost");
    return u.pathname.endsWith("/" + view) && u.searchParams.get("from_period") === "2025-01" && u.searchParams.get("to_period") === "2025-01";
  });
  expect(filtered.length).toBeGreaterThan(0);
  for (const [url] of filtered) {
    const q = new URL(String(url), "http://localhost").searchParams;
    expect(q.has("start_period")).toBe(false); expect(q.has("end_period")).toBe(false); expect(q.has("codes")).toBe(false);
  }
  fireEvent.click(screen.getByRole("button", { name: "Xem số liệu · Bảng chi tiết bệnh cụ thể" }));
  const table = screen.getByRole("table", { name: "Chi tiết số lượt bệnh cụ thể" });
  const counts = within(table).getAllByRole("row").slice(1).map(row => Number(within(row).getAllByRole("cell").at(-1)!.textContent));
  expect(counts.reduce((total, count) => total + count, 0)).toBe(5);
  choose("Từ kỳ", "Tất cả kỳ"); choose("Đến kỳ", "Tất cả kỳ");
  await waitFor(() => expect(screen.getByTestId("icd-total")).toHaveTextContent("10"));
  expect(calls.mock.calls.every(([url, init]) => init.method === "GET" && !String(url).includes("/api/dashboard/"))).toBe(true);
});

it.each(views)("%s supports calendar/text entry, rejects invalid/reversed periods, retains manual gaps and source-wide options", async view => {
  const calls = api(); mount("icd-" + view); await screen.findByTestId("icd-total");
  await selectIcdCodes(["G01*"]);
  await pickManualPeriod("Từ kỳ", "2025-02", "month");
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toHaveTextContent("02/2025");
  expect(await screen.findByText("Kỳ này chưa được ghi nhận trong danh sách nguồn.")).toBeVisible();
  expect(screen.getByRole("list", { name: "Mã bệnh đã chọn" })).toHaveTextContent("G01*");
  const popup = menu("Từ kỳ");
  expect(within(popup).getByRole("option", { name: "01/2021" })).toBeVisible();
  fireEvent.keyDown(within(popup).getByRole("searchbox"), { key: "Escape" });
  await pickManualPeriod("Từ kỳ", "2025-13");
  expect(screen.getByRole("alert")).toHaveTextContent("Nhập đúng YYYY-MM");
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toHaveTextContent("02/2025");
  fireEvent.keyDown(screen.getByLabelText("Tháng/năm"), { key: "Escape" });
  await pickManualPeriod("Từ kỳ", "2025-03");
  const before = calls.mock.calls.length;
  await pickManualPeriod("Đến kỳ", "2025-01");
  expect(screen.getByRole("alert")).toHaveTextContent("Kiểm tra khoảng thời gian");
  expect(calls.mock.calls.length).toBe(before);
  expect(screen.queryByTestId("icd-total")).toBeNull();
  choose("Đến kỳ", "Tất cả kỳ");
  await pickManualPeriod("Từ kỳ", "2026-11");
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toHaveTextContent("11/2026");
  expect(screen.getAllByText(/ngoài phạm vi/).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "Xóa lọc thời gian" }));
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toHaveTextContent("Tất cả kỳ");
  expect(screen.getByRole("list", { name: "Mã bệnh đã chọn" })).toHaveTextContent("G01*");
});

it("source catalogue is read through the existing authorized ICD API without inheriting selected filters", async () => {
  const calls = api(url => url.pathname === "/api/auth/me" ? response({ ...operator, role: "staff", permissions: ["feature.disease_analytics"] }) : undefined);
  mount("icd-gender"); await screen.findByTestId("icd-total");
  await waitFor(() => expect(screen.getByRole("button", { name: "Từ kỳ" })).not.toHaveAttribute("aria-busy", "true"));
  const source = calls.mock.calls.filter(([url]) => String(url).includes("/diseases/monthly?"));
  expect(source).toHaveLength(1);
  const q = new URL(String(source[0][0]), "http://localhost").searchParams;
  expect([...q.entries()]).toEqual([["include_unknown_age", "true"]]);
  await selectIcdCodes(["G01*"]); await pickManualPeriod("Từ kỳ", "2025-01");
  expect(calls.mock.calls.filter(([url]) => String(url).includes("/diseases/monthly?"))).toHaveLength(1);
});

it("catalogue failures remain explicit, allow manual entry and retry without using a different source", async () => {
  let failed = true;
  api(url => url.pathname === "/api/analytics/diseases/monthly" && failed ? response({ detail: "Unavailable" }, 503) : undefined);
  mount("icd-seasonal"); await screen.findByTestId("icd-total");
  const alert = await screen.findByRole("alert");
  await pickManualPeriod("Từ kỳ", "2025-01"); failed = false;
  fireEvent.click(within(alert).getByRole("button", { name: "Thử lại" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toHaveTextContent("01/2025");
  expect(within(menu("Từ kỳ")).getByRole("option", { name: "01/2021" })).toBeVisible();
});

it("does not turn malformed catalogue metadata into an empty successful list", async () => {
  backend(url => url.pathname === "/api/analytics/diseases/monthly" ? response({ observed_periods: null }) : undefined);
  await expect(diseasePeriods(new AbortController().signal)).rejects.toThrow("Danh sách kỳ dữ liệu chưa hợp lệ");
});
