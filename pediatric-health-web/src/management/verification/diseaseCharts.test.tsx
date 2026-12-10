import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DiseaseChart, DiseaseChartTooltip, prepareDiseaseChart } from "../analytics/diseases/DiseaseChart";
import { diseasePartitions, heatmapYears, yearCoverage, seasonalPairs, waffleCells, observedPeak } from "../analytics/diseases/diseaseChartModel";
import { PartitionTooltip, genderColumns } from "../analytics/diseases/DiseaseMatrixCharts";
import { seasonColumns } from "../analytics/diseases/DiseaseSeasonColumns";
import type { DiseaseAnalysis, DiseaseView } from "../analytics/diseases/diseaseApi";
import { LanguageScope } from "../state/locale";
import { gateway } from "../network/client";
import { backend, mount, prepareDom, response, selectIcdCodes } from "./backendScenario";
import { icdResult } from "./diseaseScenario";

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); gateway.identify(null); });

it.each([
  ["seasonal", "season-stacked", ".recharts-bar"], ["age", "columns", ".recharts-bar"],
  ["monthly", "heatmap", "button[data-period]"], ["gender", "gender-100", ".recharts-bar"],
  ["trend", "gradient-area", ".recharts-area"], ["areas", "bubble-matrix", "circle"],
] as const)("%s renders its actual new chart geometry, keeping ICDs separate", async (view, kind, mark) => {
  render(<DiseaseChart data={icdResult(view, ["G01", "G01*"])} title="Biểu đồ kiểm thử" />);
  const figures = screen.getAllByRole("figure").filter(figure => !figure.closest(".mc-icd-composition"));
  expect(figures).toHaveLength(view === "monthly" ? 2 : 1);
  figures.forEach(figure => expect(figure).toHaveAttribute("data-chart-kind", kind));
  await waitFor(() => figures.forEach(figure => expect(figure.querySelectorAll(mark).length).toBeGreaterThan(0)));
  if (view === "seasonal") {
    expect(figures[0]).toHaveTextContent("Mùa khô");
    expect(figures[0]).toHaveTextContent("2025");
  }
  expect(document.body).toHaveTextContent("G01*");
});

it("age columns keep chronological bands rather than ranking their counts; unknown stays last", () => {
  const data = icdResult("age");
  data.rows = [
    { icd_code: "G01", category: "11-15 tuổi", encounters: 70 },
    { icd_code: "G01", category: null, encounters: 900 },
    { icd_code: "G01", category: "1-5 tuổi", encounters: 2 },
    { icd_code: "G01", category: "Trên 15 tuổi", encounters: 3 },
    { icd_code: "G01", category: "Dưới 1 tuổi", encounters: 1 },
    { icd_code: "G01", category: "6-10 tuổi", encounters: 6 },
  ];
  const before = structuredClone(data);
  const { records } = prepareDiseaseChart(data, "Chưa xác định");
  expect(records.map(row => row.label)).toEqual(["Dưới 1 tuổi", "1-5 tuổi", "6-10 tuổi", "11-15 tuổi", "Trên 15 tuổi", "Chưa xác định"]);
  expect(records.reduce((n, row) => n + Number(row.d0), 0)).toBe(982);
  expect(data).toEqual(before);
});

it("heatmaps retain full ICD identity, missing months, observed zeroes and twelve cells per year", () => {
  const data = icdResult("monthly", ["B02.2", "G01*", "A17.0†"]);
  data.observed_periods.push("2025-04");
  const { records, series } = prepareDiseaseChart(data, "Unknown");
  expect(series.map(s => [s.key, s.code])).toEqual([["d0", "B02.2"], ["d1", "G01*"], ["d2", "A17.0†"]]);
  const cells = heatmapYears(data, records, "d0")[0].cells;
  expect(cells).toHaveLength(12);
  expect(cells[1]).toEqual({ period: "2025-02", value: null });
  expect(cells[3]).toEqual({ period: "2025-04", value: 0 });
  render(<DiseaseChart data={data} title="Số lượt theo tháng" />);
  const figure = screen.getByRole("figure", { name: "Số lượt theo tháng · B02.2" });
  const missing = within(figure).getByRole("button", { name: /B02.2 · 02\/2025 · Chưa có dữ liệu nguồn/ });
  const zero = within(figure).getByRole("button", { name: /B02.2 · 04\/2025 · 0 lượt/ });
  expect(missing).toHaveAttribute("data-level", "missing");
  expect(zero).toHaveAttribute("data-level", "zero");
  fireEvent.focus(missing);
  expect(within(figure).getByRole("status")).toHaveTextContent("02/2025 · Chưa có dữ liệu nguồn");
  fireEvent.click(zero);
  expect(within(figure).getByRole("status")).toHaveTextContent("04/2025 · 0 lượt");
});

it("coverage marks incomplete, empty and complete years without counting only disease-positive months", () => {
  const data = icdResult("seasonal");
  data.observed_periods = Array.from({ length: 12 }, (_, i) => "2024-" + String(i + 1).padStart(2, "0"));
  data.observed_periods.push("2026-03");
  expect(yearCoverage(data)).toEqual([{ year: 2024, months: 12 }, { year: 2025, months: 0 }, { year: 2026, months: 1 }]);
  render(<DiseaseChart data={data} title="Số lượt theo tháng" />);
  const coverage = screen.getByRole("list", { name: "Độ phủ tháng trong bộ lọc" });
  const items = within(coverage).getAllByRole("listitem");
  expect(items[0]).toHaveAttribute("data-complete", "true");
  expect(items[1]).toHaveAttribute("data-complete", "false");
  expect(items[2]).toHaveTextContent("1/12 tháng");
});

it("gender comparison uses each exact ICD's own denominator and includes unspecified gender", async () => {
  const data = icdResult("gender", ["G01", "G01*"]);
  data.rows[0].encounters = 3; data.rows[1].encounters = 7;
  data.rows[2].encounters = 5; data.rows[3].encounters = 15;
  data.diseases[0].encounters = 10; data.diseases[1].encounters = 20;
  render(<DiseaseChart data={data} title="Giới tính" />);
  const rows = within(screen.getByRole("table", { name: "Giới tính: số lượt và tỷ trọng" })).getAllByRole("row");
  expect(rows[1]).toHaveTextContent("G013 · 30%7 · 70%");
  expect(rows[2]).toHaveTextContent("G01*5 · 25%15 · 75%");
  expect(genderColumns(data, "Chưa xác định")).toMatchObject({ valid: true, rows: [{ total: 10, raw0: 3, p0: 30 }, { total: 20, raw0: 5, p0: 25 }] });
  const { container } = render(<PartitionTooltip item={{ id: "", label: "Chưa xác định", names: [], value: 0, color: "#657787" }} total={0} code="G01" />);
  expect(container).not.toHaveTextContent(/NaN|Infinity/);
});

it.each(["gender", "areas"] as const)("%s refuses misleading proportions when category and summary totals disagree", view => {
  const data = icdResult(view);
  data.diseases[0].encounters = 99;
  render(<DiseaseChart data={data} title="Kiểm tra tổng" />);
  expect(screen.getByRole("alert")).toHaveTextContent("Tổng phân loại chưa khớp");
  expect(document.querySelector(".mc-waffle-cell, .mc-province-tile")).toBeNull();
});

it("treemap retains all provinces, unknown locations and name variants without merging ICD identities", async () => {
  const data = icdResult("areas", ["G01", "G01*"]);
  data.rows = Array.from({ length: 63 }, (_, i) => ({ icd_code: "G01", category: String(i + 1).padStart(2, "0"), area_name: "Địa phương có tên dài số " + (i + 1), encounters: i + 1 }));
  data.rows.push({ icd_code: "G01", category: "01", area_name: "Tên khác của tỉnh 01", encounters: 5 },
    { icd_code: "G01", category: null, area_name: null, encounters: 7 },
    { icd_code: "G01*", category: "01", area_name: "Tỉnh của mã có sao", encounters: 2 });
  data.diseases[0].encounters = 2028; data.diseases[1].encounters = 2;
  const before = structuredClone(data);
  const items = diseasePartitions(data, "G01", "Chưa xác định");
  expect(items).toHaveLength(64);
  expect(items.reduce((n, item) => n + item.value, 0)).toBe(2028);
  expect(items.find(item => item.id === "01")).toMatchObject({ value: 6, names: ["Địa phương có tên dài số 1", "Tên khác của tỉnh 01"] });
  render(<DiseaseChart data={data} title="Địa phương" />);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "treemap" } });
  const figure = screen.getByRole("figure", { name: "Số lượt theo địa phương · G01" });
  await waitFor(() => expect(figure.querySelectorAll(".mc-province-tile")).toHaveLength(64));
  fireEvent.focus(within(figure).getByRole("button", { name: /Chưa xác định · 7 lượt/ }));
  expect(figure).toHaveTextContent("0,3% · trong 2.028");
  fireEvent.click(screen.getByRole("button", { name: /Phóng to/ }));
  const dialog = screen.getByRole("dialog", { name: "Địa phương" });
  fireEvent.click(within(dialog).getByRole("button", { name: /Xem số liệu/ }));
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Tìm trong Dữ liệu biểu đồ" }), { target: { value: "Tên khác của tỉnh 01" } });
  expect(within(dialog).getByRole("table", { name: "Dữ liệu biểu đồ" })).toHaveTextContent("Tên khác của tỉnh 01");
  fireEvent.click(within(dialog).getByRole("button", { name: "Đóng biểu đồ" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(data).toEqual(before);
});

it("trend emphasis preserves all five lines without calling the API", async () => {
  const codes = ["G01", "G01*", "A17.0†", "A91", "B02.2"];
  const calls = backend(url => url.pathname === "/api/analytics/diseases/trend" ? response(icdResult("trend", codes)) : undefined);
  mount("icd-trend"); await selectIcdCodes(codes);
  await screen.findByTestId("icd-total");
  const buttons = within(screen.getByRole("list", { name: "Chú giải mã bệnh" })).getAllByRole("button");
  const count = calls.mock.calls.length;
  fireEvent.click(buttons[2]);
  expect(buttons[2]).toHaveAttribute("aria-pressed", "true");
  expect(buttons[0]).toHaveAttribute("aria-pressed", "false");
  await waitFor(() => expect(screen.getByRole("figure", { name: "Diễn biến số lượt theo thời gian" }).querySelectorAll(".recharts-area")).toHaveLength(5));
  expect(calls.mock.calls).toHaveLength(count);
});

it.each(["monthly", "gender", "areas"] as const)("%s replaces displayed counts and selection details when filters change", async view => {
  const first = icdResult(view), next = icdResult(view);
  const { rerender } = render(<DiseaseChart data={first} title="Theo bộ lọc" />);
  if (view === "monthly") fireEvent.click(screen.getByRole("button", { name: /G01 · 01\/2025/ }));
  else if (view === "gender") fireEvent.click(screen.getByRole("button", { name: /Chưa xác định/ }));
  else {
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Tỉnh kiểm thử/ }).length).toBeGreaterThan(0));
    fireEvent.focus(screen.getAllByRole("button", { name: /Tỉnh kiểm thử/ })[0]);
  }
  next.rows.forEach(row => { row.encounters = 9; }); next.diseases[0].encounters = 18;
  rerender(<DiseaseChart data={next} title="Theo bộ lọc" />);
  if (view === "monthly") expect(screen.getByRole("status")).toHaveTextContent("9 lượt");
  else {
    expect(document.querySelector(".mc-partition-detail")).toHaveTextContent("9 lượt");
    expect(document.querySelector(".mc-partition-detail")).not.toHaveTextContent("trong 2");
  }
});

it("English controls and full long disease names remain available", () => {
  localStorage.setItem("sd_preferences", JSON.stringify({ language: "en" }));
  const data: DiseaseAnalysis = icdResult("gender");
  data.diseases[0].disease_name = "A long recorded disease name with descriptive terms";
  render(<LanguageScope><DiseaseChart data={data} title="Encounters by gender" /></LanguageScope>);
  expect(screen.getByRole("button", { name: "Expand chart · Encounters by gender" })).toBeVisible();
  expect(screen.getByTitle(data.diseases[0].disease_name)).toHaveTextContent(data.diseases[0].disease_name);
});

it("Cartesian tooltip distinguishes unobserved data from zero without changing values", () => {
  const { series } = prepareDiseaseChart(icdResult("trend", ["G01", "G01*"]), "Unknown");
  render(<DiseaseChartTooltip active label="2025-02" payload={[{ payload: { d0: null, d1: 0 } }]} series={series} />);
  expect(screen.getByText("Chưa có dữ liệu")).toBeVisible();
  expect(screen.getByText("0")).toBeVisible();
  expect(screen.getByText("02/2025")).toBeVisible();
});

it.each([375, 1440])("all six chart geometries remain valid at a simulated %spx container (not browser visual QA)", async width => {
  vi.stubGlobal("ResizeObserver", class {
    constructor(private notify: ResizeObserverCallback) {}
    observe(element: Element) { this.notify([{ target: element, contentRect: { width, height: 320 } } as ResizeObserverEntry], this as unknown as ResizeObserver); }
    unobserve() {} disconnect() {}
  });
  const views: DiseaseView[] = ["seasonal", "age", "monthly", "gender", "trend", "areas"];
  const { rerender, container } = render(<DiseaseChart data={icdResult("seasonal")} title="Responsive" />);
  for (const view of views) {
    rerender(<DiseaseChart key={view} data={icdResult(view)} title="Responsive" />);
    await waitFor(() => expect(container.querySelector(view === "monthly" ? "button[data-period]" : view === "areas" ? ".mc-province-matrix circle" : ".recharts-surface")).not.toBeNull());
    expect(container.querySelectorAll("[data-chart-kind]")).toHaveLength(1);
    const paths = Array.from(container.querySelectorAll("path")).map(path => path.getAttribute("d") || "");
    expect(paths.every(path => !/NaN|Infinity/.test(path))).toBe(true);
    if (view === "monthly") expect(container.querySelector(".mc-heat-scroll")).not.toBeNull();
    if (view === "age") expect(container.querySelector(".mc-disease-cartesian-scroll")).not.toBeNull();
  }
});

it("expanded chart closes on Escape and returns focus without altering the main filters", async () => {
  render(<DiseaseChart data={icdResult("monthly")} title="Tháng" />);
  const trigger = screen.getByRole("button", { name: /Phóng to/ });
  trigger.focus(); fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Tháng" });
  expect(within(dialog).getByRole("button", { name: "Đóng biểu đồ" })).toHaveFocus();
  fireEvent(dialog, new Event("cancel", { bubbles: true, cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger).toHaveFocus();
});

it.each(["seasonal", "trend"] as const)("%s places a meaningful multi-ICD composition next to the chart without changing its counts", async view => {
  const data = icdResult(view, ["G01", "G01*"]);
  render(<DiseaseChart data={data} title="So sánh" />);
  const panel = screen.getByRole("complementary", { name: "Cơ cấu lượt theo mã bệnh" });
  expect(panel.closest(".mc-disease-comparison-layout")?.querySelector(".mc-disease-chart-main figure")).not.toBeNull();
  const codes = within(panel).getAllByRole("listitem");
  expect(codes).toHaveLength(2);
  expect(codes[0]).toHaveTextContent("G01");
  expect(codes[1]).toHaveTextContent("G01*");
  codes.forEach(row => expect(row).toHaveTextContent("250%"));
});

it.each(["gender", "areas"] as const)("%s keeps the single ICD partition and its reading panel together", async view => {
  render(<DiseaseChart data={icdResult(view)} title="Phân bố" />);
  if (view === "areas") fireEvent.change(screen.getByRole("combobox"), { target: { value: "treemap" } });
  const figures = screen.getAllByRole("figure");
  expect(figures).toHaveLength(1);
  for (const figure of figures) {
    const layout = figure.querySelector(".mc-partition-layout");
    expect(layout?.querySelector(view === "gender" ? ".mc-donut-canvas" : ".mc-treemap-canvas")).not.toBeNull();
    expect(layout?.querySelector(".mc-partition-reading .mc-partition-detail")).not.toBeNull();
  }
});

it("KPI cards sit between filters and chart, and filter refresh still fetches current data", async () => {
  const calls = backend(url => url.pathname === "/api/analytics/diseases/seasonal" ? response(icdResult("seasonal")) : undefined);
  mount("icd-seasonal"); await selectIcdCodes(["G01"]);
  const total = await screen.findByTestId("icd-total");
  const panel = document.querySelector(".mc-icd-chart-card") as HTMLElement;
  expect(panel).not.toBeNull();
  expect(total.closest(".mc-icd-chart-card")).toBeNull();
  expect(within(panel).getByRole("heading", { name: "Số lượt theo mùa và năm" })).toBeVisible();
  expect(panel.querySelector(".mc-panel-description")).toBeNull();
  expect(screen.queryByText(/Thống kê lịch sử theo mã ICD chính/)).toBeNull();
  expect(screen.queryByText(/Màu của từng mã được giữ nhất quán/)).toBeNull();
  const count = calls.mock.calls.filter(([url]) => String(url).includes("/diseases/seasonal?")).length;
  fireEvent.click(screen.getByRole("button", { name: "Làm mới số liệu" }));
  await waitFor(() => expect(calls.mock.calls.filter(([url]) => String(url).includes("/diseases/seasonal?")).length).toBe(count + 1));
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("2");
});

it("season columns preserve unclassified seasons, years, exact ICDs and missing cells", () => {
  const data = icdResult("seasonal", ["G01", "G01*"]);
  data.rows = [
    { icd_code: "G01", year: 2024, category: "Mùa khô", encounters: 4 },
    { icd_code: "G01", year: 2024, category: "Mùa mưa", encounters: 7 },
    { icd_code: "G01", year: 2025, category: "Mùa khô", encounters: 2 },
    { icd_code: "G01", year: null, category: null, encounters: 3 },
    { icd_code: "G01", year: 2024, category: "Đông", encounters: 5 },
    { icd_code: "G01*", year: 2024, category: "Mùa khô", encounters: 9 },
    { icd_code: "G01*", year: 2024, category: "Mùa mưa", encounters: 1 },
  ];
  data.diseases[0].encounters = 21; data.diseases[1].encounters = 10;
  const before = structuredClone(data);
  const rows = seasonalPairs(data, "G01", "Chưa xác định");
  expect(rows.flatMap(row => row.points).reduce((sum, point) => sum + point.value, 0)).toBe(21);
  expect(rows.find(row => row.label === "2025")?.points).toEqual([{ season: "Mùa khô", value: 2, kind: "dry" }]);
  render(<DiseaseChart data={data} title="Mùa" />);
  const figure = screen.getByRole("figure", { name: "Số lượt theo mùa và năm" });
  expect(figure).toHaveAttribute("data-chart-kind", "season-stacked");
  const columns = seasonColumns(data, "Chưa xác định");
  expect(columns.find(row => row.label === "2024 · Mùa mưa")).toMatchObject({ d0: 7, d1: 1, total: 8 });
  expect(columns.find(row => row.label === "2025 · Mùa khô")).toMatchObject({ d0: 2, d1: null, total: 2 });
  expect(columns.find(row => row.label === "Chưa xác định · Chưa xác định")).toMatchObject({ d0: 3, d1: null });
  expect(columns.reduce((sum, row) => sum + Number(row.total), 0)).toBe(31);
  expect(figure).toHaveTextContent("Đông");
  expect(data).toEqual(before);
});

it.each([[1, 2], [1, 999], [7, 6]])("waffle fractional cells preserve exact %s:%s shares, including sub-one-percent categories", (first, second) => {
  const total = first + second;
  const items = [{ id: "A", label: "A", names: ["A"], value: first, color: "teal" }, { id: "B", label: "B", names: ["B"], value: second, color: "indigo" }];
  const before = structuredClone(items), cells = waffleCells(items, total);
  expect(cells).toHaveLength(100);
  expect(cells.flat().reduce((sum, slice) => sum + slice.width, 0)).toBeCloseTo(100, 10);
  expect(cells.flat().filter(slice => slice.item.id === "A").reduce((sum, slice) => sum + slice.width, 0)).toBeCloseTo(first / total * 100, 10);
  expect(cells.flat().some(slice => slice.width > 0 && slice.width < 1)).toBe(true);
  expect(items).toEqual(before);
});

it("trend annotation selects the actual positive peak, excludes missing/undated values and follows the emphasized ICD", () => {
  expect(observedPeak([{ label: "2025-01", d0: 0 }, { label: "2025-02", d0: null }, { label: "Unknown", d0: 999 }], "d0")).toBeUndefined();
  expect(observedPeak([{ label: "2025-01", d0: 7 }, { label: "2025-02", d0: 7 }], "d0")?.label).toBe("2025-01");
  const data = icdResult("trend", ["G01", "G01*"]);
  [3, 9, 14, 2].forEach((value, i) => { data.rows[i].encounters = value; });
  data.diseases[0].encounters = 12; data.diseases[1].encounters = 16;
  render(<DiseaseChart data={data} title="Xu hướng" />);
  expect(document.querySelector(".mc-peak-label")).toHaveTextContent("Đỉnh 9");
  expect(document.querySelector(".mc-peak-label title")).toHaveTextContent("G01 · 03/2025 · 9");
  const legend = screen.getByRole("list", { name: "Chú giải mã bệnh" });
  fireEvent.click(within(legend).getAllByRole("button")[1]);
  expect(document.querySelector(".mc-peak-label")).toHaveTextContent("Đỉnh 14");
  expect(document.querySelector(".mc-peak-label title")).toHaveTextContent("G01* · 01/2025 · 14");
  expect(screen.getByRole("figure").querySelectorAll(".recharts-area")).toHaveLength(2);
});
