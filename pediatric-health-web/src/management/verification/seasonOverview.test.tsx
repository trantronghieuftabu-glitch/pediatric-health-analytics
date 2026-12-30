import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { backend, mount, prepareDom, response, seasonProfileScenario } from "./backendScenario";
import { loadSeasonProfile, monthlyYearSeries } from "../analytics/SeasonOverview";

beforeAll(async () => { await import("../analytics/SeasonStudy"); });
beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("renders only the active tab and uses one seasonal snapshot across all three tabs", async () => {
  const requests = backend(); mount("seasonal");
  for (const name of ["Tổng lượt và tỷ trọng theo mùa", "Phân bố nhóm tuổi theo mùa"])
    expect(await screen.findByRole("region", { name })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Tổng quan" })).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByLabelText("Số nhóm hiển thị")).toBeNull();
  const overview = screen.getByRole("tab", { name: "Tổng quan" });
  fireEvent.keyDown(overview, { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "Nhóm bệnh" })).toHaveFocus();
  expect(screen.getByRole("region", { name: "Phân bố nhóm bệnh theo mùa" })).toBeVisible();
  expect(screen.getByLabelText("Số nhóm hiển thị")).toHaveValue("10");
  expect(screen.queryByRole("region", { name: "Tổng lượt và tỷ trọng theo mùa" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Theo thời gian" }));
  expect(screen.getByRole("region", { name: "Xu hướng số lượt bệnh theo tháng" })).toBeVisible();
  expect(screen.queryByLabelText("Số nhóm hiển thị")).toBeNull();
  const calls = requests.mock.calls.filter(([url]) => String(url).includes("/api/dashboard/"));
  expect(calls).toHaveLength(1);
  expect(String(calls[0][0])).toContain("seasonal-profile");
  expect(screen.getByLabelText("Mùa")).toHaveValue("");
  expect(within(screen.getByRole("region", { name: "Bộ lọc phân tích" })).getAllByRole("combobox")).toHaveLength(1);
});

it("changes the shared season once while month comparison and heatmap reuse loaded observations", async () => {
  const calls = backend(); mount("seasonal");
  await screen.findByRole("region", { name: "Phân bố nhóm tuổi theo mùa" });
  fireEvent.change(screen.getByLabelText("Mùa"), { target: { value: "Mùa mưa" } });
  await waitFor(() => expect(calls.mock.calls.some(([url]) => new URL(String(url), "http://localhost").searchParams.get("season") === "Mùa mưa")).toBe(true));
  await waitFor(() => expect(screen.queryByText("Đang tải dữ liệu…")).toBeNull());
  const summary = document.querySelector(".mc-analysis-summary")!;
  expect(within(summary as HTMLElement).getByText("7")).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: "Theo thời gian" }));
  expect(screen.getByLabelText("Tháng so sánh")).toHaveValue("5");
  const count = calls.mock.calls.length;
  fireEvent.change(screen.getByLabelText("Tháng so sánh"), { target: { value: "6" } });
  fireEvent.change(screen.getByLabelText("Kiểu biểu đồ · Xu hướng số lượt bệnh theo tháng"), { target: { value: "heatmap" } });
  expect(await screen.findByRole("button", { name: "5/2025 · Có dữ liệu · 7 lượt" })).toBeVisible();
  expect(calls.mock.calls.length).toBe(count);
  expect(screen.getByRole("button", { name: "1/2025 · Ngoài mùa đang chọn" })).not.toHaveAttribute("data-count");
  const expand = screen.getByRole("button", { name: "Phóng to · Xu hướng số lượt bệnh theo tháng" });
  fireEvent.click(expand);
  const dialog = screen.getByRole("dialog", { name: "Xu hướng số lượt bệnh theo tháng" });
  expect(within(dialog).getByRole("table", { name: "Heatmap lượt bệnh viện theo tháng và năm" })).toBeVisible();
});

it("keeps Top and chart view in the groups tab without refetching on tab switches", async () => {
  const calls = backend(); mount("seasonal");
  fireEvent.click(await screen.findByRole("tab", { name: "Nhóm bệnh" }));
  fireEvent.change(screen.getByLabelText("Số nhóm hiển thị"), { target: { value: "8" } });
  await waitFor(() => expect(calls.mock.calls.some(([url]) => String(url).includes("limit=8"))).toBe(true));
  const chart = "Kiểu biểu đồ · Phân bố nhóm bệnh theo mùa";
  fireEvent.change(await screen.findByLabelText(chart), { target: { value: "donut" } });
  const count = calls.mock.calls.length;
  fireEvent.click(screen.getByRole("tab", { name: "Tổng quan" }));
  fireEvent.click(screen.getByRole("tab", { name: "Nhóm bệnh" }));
  expect(screen.getByLabelText("Số nhóm hiển thị")).toHaveValue("8");
  expect(screen.getByLabelText(chart)).toHaveValue("donut");
  expect(calls.mock.calls.length).toBe(count);
});

it("monthly series preserves missing observations, observed zero and chronological years", () => {
  const rows = [{ year: 2025, month: 2, case_count: 0 }, { year: 2024, month: 5, case_count: 3 }];
  const snapshot = JSON.stringify(rows), series = monthlyYearSeries(rows);
  expect(series.years).toEqual([2024, 2025]);
  expect(series.records).toHaveLength(12);
  expect(series.records[1].year_2025).toBe(0);
  expect(series.records[0].year_2025).toBeNull();
  expect(series.records[4].year_2024).toBe(3);
  expect(JSON.stringify(rows)).toBe(snapshot);
  expect(monthlyYearSeries([]).records).toEqual([]);
});

it("handles empty observations without fabricating a seasonal distribution", async () => {
  backend(url => url.pathname.endsWith("/seasonal-profile") ? response(seasonProfileScenario("", [])) : undefined);
  mount("seasonal");
  await screen.findByRole("region", { name: "Phân bố nhóm tuổi theo mùa" });
  expect(screen.getAllByText("Chưa có dữ liệu phù hợp.").length).toBeGreaterThan(0);
  expect(screen.queryByText(/NaN|Infinity/)).toBeNull();
});

it("shows a recoverable profile error and rejects inconsistent totals", async () => {
  let failed = true;
  backend(url => url.pathname.endsWith("/seasonal-profile") && failed ? response({ detail: "Synthetic unavailable" }, 503) : undefined);
  mount("seasonal");
  expect(await screen.findByRole("alert")).toHaveTextContent("Synthetic unavailable");
  expect(screen.queryByRole("region", { name: "So sánh mùa" })).toBeNull();
  failed = false; fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
  await screen.findByRole("region", { name: "Phân bố nhóm tuổi theo mùa" });
  cleanup();
  backend(url => url.pathname.endsWith("/seasonal-profile") ? response({ ...seasonProfileScenario(), total_cases: 999 }) : undefined);
  await expect(loadSeasonProfile(new AbortController().signal, "", 10)).rejects.toThrow(/chưa nhất quán/);
});
