import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { backend, mount, prepareDom, response, seasonProfileScenario } from "./backendScenario";
import { loadSeasonProfile, monthlyYearSeries } from "../analytics/SeasonOverview";

beforeAll(async () => { await import("../analytics/SeasonStudy"); });
beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("renders all four analytical questions with one aggregate read and existing display choices", async () => {
  const requests = backend(); mount("seasonal");
  for (const name of ["Xu hướng số lượt bệnh theo tháng", "Tổng lượt và tỷ trọng theo mùa", "Phân bố nhóm tuổi theo mùa", "So sánh mùa"])
    expect(await screen.findByRole("region", { name })).toBeVisible();
  expect(screen.getByRole("region", { name: "Phân bố nhóm bệnh theo mùa" })).toBeVisible();
  const calls = requests.mock.calls.filter(([url]) => String(url).includes("/api/dashboard/"));
  expect(calls).toHaveLength(1);
  expect(String(calls[0][0])).toContain("seasonal-profile");
  expect(screen.getByLabelText("Mùa")).toHaveValue("");
  expect(screen.getByText(/Mùa áp dụng cho toàn bộ biểu đồ/)).toBeVisible();
});

it("changes the shared season once while month comparison and heatmap reuse loaded observations", async () => {
  const calls = backend(); mount("seasonal");
  await screen.findByRole("region", { name: "Phân bố nhóm tuổi theo mùa" });
  fireEvent.change(screen.getByLabelText("Mùa"), { target: { value: "Mùa mưa" } });
  await waitFor(() => expect(calls.mock.calls.some(([url]) => new URL(String(url), "http://localhost").searchParams.get("season") === "Mùa mưa")).toBe(true));
  await waitFor(() => expect(screen.queryByText("Đang tải dữ liệu…")).toBeNull());
  expect(screen.getByLabelText("Tháng so sánh qua các năm")).toHaveValue("5");
  const summary = document.querySelector(".mc-analysis-summary")!;
  expect(within(summary as HTMLElement).getByText("7")).toBeVisible();
  const count = calls.mock.calls.length;
  fireEvent.change(screen.getByLabelText("Tháng so sánh qua các năm"), { target: { value: "6" } });
  fireEvent.change(screen.getByLabelText("Hiển thị theo thời gian"), { target: { value: "heatmap" } });
  expect(await screen.findByRole("button", { name: "5/2025 · Có dữ liệu · 7 lượt" })).toBeVisible();
  expect(calls.mock.calls.length).toBe(count);
  expect(screen.getByRole("button", { name: "1/2025 · Ngoài mùa đang chọn" })).not.toHaveAttribute("data-count");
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
  await screen.findByRole("region", { name: "So sánh mùa" });
  cleanup();
  backend(url => url.pathname.endsWith("/seasonal-profile") ? response({ ...seasonProfileScenario(), total_cases: 999 }) : undefined);
  await expect(loadSeasonProfile(new AbortController().signal, "", 10)).rejects.toThrow(/chưa nhất quán/);
});
