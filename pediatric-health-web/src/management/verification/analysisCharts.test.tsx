import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Plot, ChartTooltip } from "../interface/Plot";
import { smallMultipleData, SeriesTooltip } from "../interface/SmallMultiples";
import { SeasonHeatmap, loadSeasonCalendar, monthsForSeason, seasonCalendar } from "../analytics/SeasonHeatmap";
import { backend, mount, operator, prepareDom, response, pickManualPeriod, seasonProfileScenario } from "./backendScenario";
import { openChartData } from "./chartDetailsScenario";
import type { Row } from "../network/client";

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const loaded = async () => waitFor(() => expect(screen.queryAllByText("Đang tải dữ liệu…")).toHaveLength(0));

it("Forecast uses two grouped bars, explicit chart ordering, full source names and a missing previous value", async () => {
  const rows = [
    { forecast_period: "2025-05", disease_group: "Disease A", previous_cases: 8, predicted_cases: 9 },
    { forecast_period: "2025-05", disease_group: "Disease B", previous_cases: null, predicted_cases: 20 },
  ];
  const original = JSON.stringify(rows);
  const requests = backend((url) => url.pathname === "/api/forecast/group-summary" ? response(rows) : undefined);
  mount("forecast");
  const chart = await screen.findByRole("figure", { name: "So sánh dự đoán" });
  expect(chart.querySelector(".recharts-line")).toBeNull();
  await waitFor(() => expect(chart.querySelectorAll(".recharts-bar")).toHaveLength(2));
  const names = () => [...chart.querySelectorAll(".recharts-yAxis .recharts-cartesian-axis-tick")].map((tick) => tick.textContent);
  expect(names()).toEqual(["Disease B", "Disease A"]);
  expect(screen.getByText(/Một số nhóm chưa có số liệu kỳ trước/)).toBeVisible();
  await loaded(); const count = requests.mock.calls.length;
  fireEvent.change(screen.getByLabelText("Thứ tự biểu đồ"), { target: { value: "source" } });
  expect(names()).toEqual(["Disease A", "Disease B"]);
  await openChartData("Lượt bệnh viện trước và sau dự báo");
  const table = screen.getByRole("table", { name: "Nhóm dự đoán" });
  const cells = within(within(table).getAllByRole("row")[2]).getAllByRole("cell");
  expect(cells[2]).toHaveTextContent("—");
  fireEvent.change(screen.getByLabelText("Kiểu biểu đồ · So sánh dự đoán"), { target: { value: "column" } });
  fireEvent.click(screen.getByRole("button", { name: "Phóng to · So sánh dự đoán" }));
  const dialog = screen.getByRole("dialog", { name: "So sánh dự đoán" });
  expect(within(dialog).queryByLabelText("Kiểu biểu đồ")).toBeNull();
  await waitFor(() => expect(within(dialog).getByRole("figure").querySelectorAll(".recharts-xAxis .recharts-cartesian-axis-tick")).toHaveLength(2));
  fireEvent.click(within(dialog).getByRole("button", { name: "Đóng biểu đồ" }));
  expect(requests.mock.calls.length).toBe(count);
  expect(JSON.stringify(rows)).toBe(original);
});

it("Forecast tooltip shows the complete disease, forecast period and missing-versus-zero values", () => {
  render(<ChartTooltip active label="A long disease name without truncation" fields={[{ key: "forecast_period", label: "Kỳ dự báo" }]}
    payload={[{ name: "Kỳ trước", value: null, payload: { forecast_period: "2025-05" } }, { name: "Dự báo", value: 0 }]} />);
  expect(screen.getByText("A long disease name without truncation")).toBeVisible();
  expect(screen.getByText("2025-05")).toBeVisible();
  expect(screen.getByText("Chưa có số liệu")).toBeVisible();
  expect(screen.getByText("0")).toBeVisible();
});

it.each([5, 8, 10])("shows every entry in a %i-series tooltip with a shared unit and stacked total", count => {
  const source = Array.from({ length: count }, (_, i) => ({ name: `Nhóm ${i + 1}`, value: i, unit: "lượt", color: "green" }));
  render(<ChartTooltip active label="2025-04" payload={source} stacked />);
  const tooltip = screen.getByRole("tooltip");
  expect(tooltip).toHaveAttribute("data-columns", count <= 5 ? "1" : "2");
  expect(within(tooltip).getAllByRole("listitem")).toHaveLength(count);
  expect(within(tooltip).getAllByText("lượt")).toHaveLength(1);
  expect(Array.from(tooltip.querySelectorAll(".mc-tooltip-label"), row => row.textContent)).toEqual(source.map(row => row.name));
  expect(within(tooltip).getByText("Tổng").nextElementSibling).toHaveTextContent(String(count * (count - 1) / 2));
});

const calendarRows = [
  { year: 2024, month: 5, case_count: 0 },
  { year: 2024, month: 7, case_count: 14 },
  { year: 2024, month: 8, case_count: null },
  { year: 2024, month: 12, case_count: 100 },
  { year: 2025, month: 5, case_count: 7 },
];
it("heatmap keeps exact seasonal totals and distinguishes zero, missing and excluded months", () => {
  const original = JSON.stringify(calendarRows);
  const rainy = seasonCalendar(calendarRows, "Mùa mưa");
  expect(rainy[0].cells[4]).toMatchObject({ value: 0, state: "observed" });
  expect(rainy[0].cells[5]).toMatchObject({ value: null, state: "missing" });
  expect(rainy[0].cells[7]).toMatchObject({ value: null, state: "missing" });
  expect(rainy[0].cells[11]).toMatchObject({ value: null, state: "excluded" });
  expect(rainy.flatMap((row) => row.cells).reduce((total, cell) => total + (cell.value ?? 0), 0)).toBe(21);
  expect(monthsForSeason("Mùa khô")).toEqual([1, 2, 3, 4, 12]);
  expect(seasonCalendar(calendarRows, "Mùa khô")[0].cells[11].value).toBe(100);
  expect(JSON.stringify(calendarRows)).toBe(original);
});

it("heatmap provides keyboard inspection, a theme-based scale and full paginated detail", async () => {
  render(<div className="mc-workspace"><SeasonHeatmap records={calendarRows} season="Mùa mưa" /></div>);
  const zero = screen.getByRole("button", { name: "5/2024 · Có dữ liệu · 0 lượt" });
  const missing = screen.getByRole("button", { name: "6/2024 · Thiếu dữ liệu" });
  expect(zero).toHaveAttribute("data-state", "observed");
  expect(zero).toHaveAttribute("data-count", "0");
  expect(missing).not.toHaveAttribute("data-count");
  fireEvent.focus(zero);
  expect(screen.getByRole("tooltip")).toHaveTextContent("0 lượt");
  fireEvent.focus(missing);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Thiếu dữ liệu");
  expect(screen.getByRole("tooltip")).not.toHaveTextContent("0 lượt");
  expect(screen.getByRole("button", { name: "7/2024 · Có dữ liệu · 14 lượt" })).toHaveAttribute("data-strong", "true");
  expect(zero.style.getPropertyValue("--heat-intensity")).toBe("10%");
  expect(screen.getByRole("button", { name: "7/2024 · Có dữ liệu · 14 lượt" }).style.getPropertyValue("--heat-intensity")).toBe("100%");
  await openChartData("Số liệu heatmap theo mùa");
  const table = screen.getByRole("table", { name: "Số liệu heatmap theo mùa" });
  expect(within(table).getAllByRole("row")).toHaveLength(15);
});

it("an entirely missing season does not fabricate a numeric zero color scale", () => {
  render(<SeasonHeatmap records={[{ year: 2025, month: 1, case_count: null }]} season="Mùa mưa" />);
  expect(screen.getByLabelText("Thang màu heatmap")).not.toHaveTextContent("Nhiều · 0");
  expect(document.querySelector('[data-state="observed"]')).toBeNull();
});

it("duplicate or invalid monthly data cannot silently become a valid heatmap", () => {
  expect(() => seasonCalendar([calendarRows[0], calendarRows[0]], "Mùa mưa")).toThrow(/Duplicate/);
  expect(() => seasonCalendar([{ year: 2025, month: 13, case_count: 1 }], "Mùa mưa")).toThrow(/Invalid/);
});

it("calendar loading uses the twelve existing monthly aggregates without changing their values", async () => {
  const requests = backend((url) => url.pathname === "/api/dashboard/year-over-year" ? response([{ year: 2025, month: Number(url.searchParams.get("month")), case_count: Number(url.searchParams.get("month")) }]) : undefined);
  const result = await loadSeasonCalendar(new AbortController().signal);
  expect(result).toHaveLength(12);
  expect(result.reduce((total, row) => total + Number(row.case_count), 0)).toBe(78);
  expect(requests).toHaveBeenCalledTimes(12);
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it("Staff with seasonal permission can load, switch and reuse the calendar without a broader API or repeated fetching", async () => {
  const requests = backend((url) => {
    if (url.pathname === "/api/auth/me") return response({ ...operator, role: "staff", permissions: ["feature.seasonal"] });
    if (url.pathname === "/api/dashboard/seasonal-profile") {
      return response(seasonProfileScenario(url.searchParams.get("season") || "", calendarRows.filter(row => row.case_count != null) as { year: number; month: number; case_count: number }[]));
    }
  });
  mount("seasonal");
  fireEvent.click(await screen.findByRole("tab", { name: "Theo thời gian" }));
  const view = await screen.findByLabelText("Kiểu biểu đồ · Xu hướng số lượt bệnh theo tháng");
  await loaded(); const initial = requests.mock.calls.length;
  fireEvent.change(view, { target: { value: "heatmap" } });
  expect(await screen.findByRole("button", { name: "5/2024 · Có dữ liệu · 0 lượt" })).toBeVisible();
  expect(requests.mock.calls.length - initial).toBe(0);
  const count = requests.mock.calls.length;
  fireEvent.change(view, { target: { value: "line" } });
  fireEvent.change(view, { target: { value: "heatmap" } });
  expect(requests.mock.calls.length).toBe(count);
  fireEvent.change(screen.getByLabelText("Mùa"), { target: { value: "Mùa khô" } });
  expect(await screen.findByRole("button", { name: "12/2024 · Có dữ liệu · 100 lượt" })).toBeVisible();
  expect(screen.getByRole("button", { name: "5/2024 · Ngoài mùa đang chọn" })).not.toHaveAttribute("data-count");
  expect(requests.mock.calls.filter(([url]) => String(url).startsWith("/api/dashboard/monthly-statistics"))).toHaveLength(0);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("a failed seasonal profile is recoverable and never shows stale charts", async () => {
  let failed = true;
  backend((url) => url.pathname === "/api/dashboard/seasonal-profile" && failed ? response({ detail: "Calendar unavailable" }, 503) : undefined);
  mount("seasonal");
  fireEvent.click(await screen.findByRole("tab", { name: "Theo thời gian" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Calendar unavailable");
  expect(screen.queryByRole("figure", { name: "So sánh mùa" })).toBeNull();
  failed = false;
  fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
  fireEvent.change(await screen.findByLabelText("Kiểu biểu đồ · Xu hướng số lượt bệnh theo tháng"), { target: { value: "heatmap" } });
  expect(await screen.findByRole("table", { name: "Heatmap lượt bệnh viện theo tháng và năm" })).toBeVisible();
});

const dimensions = [{ key: "a", label: "Group A" }, { key: "b", label: "Group B" }];
it("small multiples align calendars and share an absolute Y scale without interpolating missing periods", () => {
  const rows = [{ label: "2025-01", a: 0, b: 100 }, { label: "2025-03", a: null, b: 200 }];
  const original = JSON.stringify(rows);
  const model = smallMultipleData(rows, dimensions);
  expect(model.domain).toEqual([0, 200]);
  expect(model.rows).toEqual([{ label: "2025-01", a: 0, b: 100 }, { label: "2025-02", a: null, b: null }, { label: "2025-03", a: null, b: 200 }]);
  render(<div className="mc-workspace"><Plot title="Separate trends" mode="small-multiples" records={rows} dimensions={dimensions} /></div>);
  for (const dimension of dimensions) expect(screen.getByRole("figure", { name: dimension.label })).toHaveAttribute("data-y-domain", "0,200");
  expect(JSON.stringify(rows)).toBe(original);
});

it("small multiples never render 200 groups together and keep colors and scale while paging or searching", () => {
  const dims = Array.from({ length: 200 }, (_, index) => ({ key: `series${index}`, label: `Group ${String(index + 1).padStart(3, "0")}` }));
  const rows: Row[] = [
    { label: "2025-01", ...Object.fromEntries(dims.map((item, index) => [item.key, index])) },
    { label: "2025-02", ...Object.fromEntries(dims.map((item, index) => [item.key, index / 2])) },
  ];
  render(<div className="mc-workspace"><Plot title="Large trends" mode="small-multiples" records={rows} dimensions={dims} /></div>);
  expect(screen.getAllByRole("figure")).toHaveLength(6);
  expect(screen.getByRole("figure", { name: "Group 001" })).toHaveAttribute("data-y-domain", "0,199");
  fireEvent.click(within(screen.getByRole("navigation", { name: "Phân trang biểu đồ riêng" })).getByRole("button", { name: "Trang sau" }));
  expect(screen.getAllByRole("figure")).toHaveLength(6);
  expect(screen.getByRole("figure", { name: "Group 007" })).toBeVisible();
  const color = screen.getByRole("figure", { name: "Group 007" }).querySelector(".recharts-line-curve")?.getAttribute("stroke");
  expect(color).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Tìm trong nhóm đã chọn"), { target: { value: "Group 007" } });
  expect(screen.getAllByRole("figure")).toHaveLength(1);
  expect(screen.getByRole("figure").querySelector(".recharts-line-curve")?.getAttribute("stroke")).toBe(color);
  expect(screen.getByRole("figure")).toHaveAttribute("data-y-domain", "0,199");
  fireEvent.change(screen.getByLabelText("Tìm trong nhóm đã chọn"), { target: { value: "Group 200" } });
  expect(screen.getByRole("figure", { name: "Group 200" })).toBeVisible();
});

it("a missing calendar month breaks the rendered line instead of connecting its neighbours", () => {
  render(<Plot title="Gap check" mode="small-multiples" records={[{ label: "2025-01", a: 1 }, { label: "2025-03", a: 3 }]} dimensions={[dimensions[0]]} />);
  const path = screen.getByRole("figure", { name: "Group A" }).querySelector(".recharts-line-curve");
  expect(path).not.toBeNull();
  expect(path!.getAttribute("d")?.match(/M/g)).toHaveLength(2);
});

it("switching Trend views and focus controls keeps filters and causes no data reload", async () => {
  const requests = backend(); mount("disease-trend-analysis");
  await screen.findByLabelText("Kiểu biểu đồ · Disease trends");
  await pickManualPeriod("Từ kỳ", "2025-01");
  await loaded(); const count = requests.mock.calls.length;
  const view = screen.getByLabelText("Kiểu biểu đồ · Disease trends");
  fireEvent.change(view, { target: { value: "small-multiples" } });
  expect(screen.getAllByRole("figure").some((node) => node.getAttribute("aria-label") === "Nhóm kiểm thử A")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Phóng to · Disease trends" }));
  const dialog = screen.getByRole("dialog", { name: "Disease trends" });
  expect(within(dialog).queryByLabelText("Kiểu biểu đồ")).toBeNull();
  expect(within(dialog).getByRole("figure", { name: "Nhóm kiểm thử A" })).toBeVisible();
  expect(within(dialog).queryByLabelText("Từ kỳ")).not.toBeInTheDocument();
  fireEvent.change(within(dialog).getByLabelText("Tìm nhóm bệnh"), { target: { value: "Nhóm kiểm thử B" } });
  expect(within(dialog).getByRole("figure", { name: "Nhóm kiểm thử B" })).toBeVisible();
  fireEvent.click(within(dialog).getByRole("button", { name: "Đóng biểu đồ" }));
  expect(view).toHaveValue("small-multiples");
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toHaveTextContent("01/2025");
  expect(requests.mock.calls.length).toBe(count);
  fireEvent.change(view, { target: { value: "line" } });
  expect(screen.getByRole("figure", { name: "Disease trends" })).toBeVisible();
  expect(requests.mock.calls.length).toBe(count);
});

it("small-series tooltips distinguish missing observations from measured zero", () => {
  const { rerender } = render(<SeriesTooltip active label="2025-02" payload={[{ name: "Group A", value: null }]} />);
  expect(screen.getByText("Thiếu dữ liệu")).toBeVisible();
  rerender(<SeriesTooltip active label="2025-02" payload={[{ name: "Group A", value: 0 }]} />);
  expect(screen.getByText("0")).toBeVisible();
});
