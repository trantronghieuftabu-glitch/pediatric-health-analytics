import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { backend, mount, prepareDom, pickManualPeriod } from "./backendScenario";
import { accountThemeKey } from "../theme/themes";
import { AnalysisSummary } from "../analytics/AnalysisSummary";

beforeAll(async () => {
  await Promise.all([
    import("../analytics/SeasonStudy"), import("../analytics/AgeStudy"), import("../analytics/MonthlyStudy"),
    import("../analytics/GenderStudy"), import("../analytics/TrendStudy"), import("../analytics/AreaStudy"),
    import("../analytics/diseases/DiseaseStudy"),
  ]);
});
beforeEach(prepareDom);
afterEach(() => { cleanup();vi.restoreAllMocks();vi.unstubAllGlobals(); });

it("KPI presentation distinguishes numbers, text and composite values without changing their content", () => {
  render(<AnalysisSummary label="KPI typography" items={[
    { label: "Season total", value: "81.811" },
    { label: "Age total", value: "257.764" },
    { label: "Groups", value: 10 },
    { label: "Season", value: "Mùa mưa" },
    { label: "Age range", value: <>Toàn bộ khoảng tuổi<small>Tất cả kỳ</small></> },
    { label: "Composite count", valueKind: "number", value: <>5<small> / 10</small></> },
    { label: "Year scope", valueKind: "text", value: "2025" },
    { label: "Missing", value: "—" },
  ]} />);
  const values = screen.getAllByRole("definition");
  expect(values.map(value => value.dataset.valueKind)).toEqual(["number", "number", "number", "text", "text", "number", "text", "text"]);
  expect(values.slice(0, 4).map(value => value.textContent)).toEqual(["81.811", "257.764", "10", "Mùa mưa"]);
  expect(values[4]).toHaveTextContent("Toàn bộ khoảng tuổi");
  expect(within(values[4]).getByText("Tất cả kỳ")).toBeVisible();
  expect(document.querySelectorAll(".mc-summary-icon")).toHaveLength(8);
  for (const icon of document.querySelectorAll(".mc-summary-icon svg")) expect(icon).toHaveAttribute("width", "20");
});

it("season establishes one filter card with paired header actions, then KPI/chart/table", async () => {
  const calls=backend();mount("seasonal");
  const panel=await screen.findByRole("region",{name:"Bộ lọc phân tích"});
  await waitFor(() => expect(document.querySelector(".mc-analysis-summary")).not.toBeNull());
  const seasonalIcon = screen.getByRole("region", { name: "So sánh mùa" }).querySelector("header .mc-section-symbol")!;
  const annualIcon = screen.getByRole("region", { name: "Cùng tháng qua các năm" }).querySelector("header .mc-section-symbol")!;
  expect(seasonalIcon.querySelectorAll("svg")).toHaveLength(1);
  expect(annualIcon.querySelectorAll("svg")).toHaveLength(1);
  expect(seasonalIcon.querySelector(".lucide-chart-column")).toHaveAttribute("width", "19");
  expect(annualIcon.querySelector(".lucide-chart-line")).toHaveAttribute("width", "19");
  expect(screen.getAllByRole("region",{name:"Bộ lọc phân tích"})).toHaveLength(1);
  expect(within(panel.querySelector("header")!).getByRole("button",{name:"Đặt lại mặc định"})).toBeVisible();
  expect(within(panel.querySelector("header")!).getByRole("button",{name:"Làm mới số liệu"})).toBeVisible();
  expect(panel.querySelector("footer")).toBeNull();
  expect(panel.querySelector(".mc-analysis-filter-grid")!.querySelector(".mc-primary")).toBeNull();
  expect(screen.getAllByRole("button",{name:"Đặt lại mặc định"})).toHaveLength(1);
  const page=document.querySelector(".mc-analytics-page")!;
  const kpi=page.querySelector(".mc-analysis-summary")!;
  const chart=page.querySelector(".mc-analytics-chart-panel")!;
  const table=page.querySelector(".mc-analytics-data-panel")!;
  expect(kpi.compareDocumentPosition(chart)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(chart.compareDocumentPosition(table)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Mùa"),{target:{value:"Mùa khô"}});
  await waitFor(() => expect(calls.mock.calls.some(([url])=>String(url).includes("season=M%C3%B9a+kh%C3%B4"))).toBe(true));
  fireEvent.click(screen.getByRole("button",{name:"Đặt lại mặc định"}));
  expect(screen.getByLabelText("Mùa")).toHaveValue("");
});

const pages = ["seasonal", "age-analysis", "monthly-disease-analysis", "gender-analysis", "disease-trend-analysis", "areas",
  "icd-seasonal", "icd-age", "icd-monthly", "icd-gender", "icd-trend", "icd-areas"];

it.each(pages)("%s uses the approved filter/KPI/chart/table order and refresh still reads the API", async page => {
  const calls = backend(); mount(page);
  const filter = await screen.findByRole("region", { name: "Bộ lọc phân tích" });
  await waitFor(() => expect(document.querySelector(".mc-analytics-data-panel")).not.toBeNull());
  expect(screen.getAllByRole("region", { name: "Bộ lọc phân tích" })).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: "Đặt lại mặc định" })).toHaveLength(1);
  expect(within(filter.querySelector("header")!).getByRole("button", { name: "Đặt lại mặc định" })).toBeVisible();
  const refresh = within(filter.querySelector("header")!).getByRole("button", { name: "Làm mới số liệu" });
  const actions = within(filter.querySelector(".mc-analysis-filter-actions")!).getAllByRole("button");
  expect(actions.map(button => button.textContent)).toEqual(["Đặt lại mặc định", "Làm mới số liệu"]);
  expect(filter.querySelector("footer")).toBeNull();
  expect(filter.querySelector(".mc-analysis-filter-footer")).toBeNull();
  const pageRoot = document.querySelector(".mc-analytics-page")!;
  const summaries = [...pageRoot.querySelectorAll(".mc-analysis-summary")];
  const charts = [...pageRoot.querySelectorAll(".mc-analytics-chart-panel")];
  const tables = [...pageRoot.querySelectorAll(".mc-analytics-data-panel")];
  expect(summaries.length).toBeGreaterThan(0); expect(charts.length).toBeGreaterThan(0);
  for (const kpi of summaries) expect(kpi.compareDocumentPosition(charts[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  for (const chart of charts) expect(chart.compareDocumentPosition(tables[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  if (page.startsWith("icd-")) {
    expect(screen.getByTestId("icd-mode")).toHaveTextContent("Tổng quan · Top 5");
    expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  }
  const before = calls.mock.calls.length; fireEvent.click(refresh);
  await waitFor(() => expect(calls.mock.calls.length).toBeGreaterThan(before));
  expect(calls.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
});

it.each(pages)("%s resets its real input to the original default from the shared header", async page => {
  backend(); mount(page);
  const filter = await screen.findByRole("region", { name: "Bộ lọc phân tích" });
  await waitFor(() => expect(document.querySelector(".mc-analysis-summary")).not.toBeNull());
  if (page.startsWith("icd-")) {
    await pickManualPeriod("Từ kỳ", "2025-01");
    expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("01/2025");
    fireEvent.click(screen.getByRole("button", { name: "Đặt lại mặc định" }));
    expect(await screen.findByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
    return;
  }
  const controls = [...filter.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input[type="month"],input[type="number"],select')];
  const control = controls.find(element => element.tagName === "INPUT" || (element as HTMLSelectElement).options.length > 1)!;
  const position = controls.indexOf(control), initial = control.value;
  const changed = control.tagName === "SELECT"
    ? [...(control as HTMLSelectElement).options].find(option => option.value !== initial)!.value
    : control.type === "month" ? "2025-01" : "5";
  fireEvent.change(control, { target: { value: changed } });
  expect(control.value).toBe(changed);
  fireEvent.click(within(filter.querySelector("header")!).getByRole("button", { name: "Đặt lại mặc định" }));
  await waitFor(() => {
    const restored = screen.getByRole("region", { name: "Bộ lọc phân tích" }).querySelectorAll<HTMLInputElement | HTMLSelectElement>('input[type="month"],input[type="number"],select')[position];
    expect(restored.value).toBe(initial);
  });
});

it("gender keeps a two-field group and a four-field group with independent scopes and one refresh", async () => {
  const calls = backend(); mount("gender-analysis");
  const filter = await screen.findByRole("region", { name: "Bộ lọc phân tích" });
  await waitFor(() => expect(document.querySelectorAll(".mc-analysis-summary")).toHaveLength(2));
  const overall = within(filter).getByRole("group", { name: "Phân bố giới tính" });
  const groups = within(filter).getByRole("group", { name: "Giới tính theo nhóm bệnh" });
  expect(overall.querySelector(".mc-analysis-filter-group-pair")).not.toBeNull();
  expect(overall.querySelectorAll(".mc-analysis-filter-group-grid > .mc-field")).toHaveLength(2);
  expect(groups.querySelectorAll(".mc-analysis-filter-group-grid > .mc-field")).toHaveLength(4);
  expect(within(filter).queryByText("Hai phạm vi lọc độc lập: toàn bộ và theo nhóm bệnh")).toBeNull();
  fireEvent.change(within(overall).getByLabelText("Phạm vi"), { target: { value: "year" } });
  fireEvent.change(within(overall).getByLabelText("Năm"), { target: { value: "2025" } });
  expect(within(groups).getByLabelText("Phạm vi")).toHaveValue("period");
  fireEvent.change(within(groups).getByLabelText("Kỳ dữ liệu"), { target: { value: "2025-04" } });
  await waitFor(() => {
    expect(calls.mock.calls.some(([url]) => String(url).includes("cases-by-gender?") && String(url).includes("year=2025"))).toBe(true);
    expect(calls.mock.calls.some(([url]) => String(url).includes("disease-by-gender?") && String(url).includes("period=2025-04"))).toBe(true);
  });
});

it.each(["light", "ocean"])("the shared layout inherits %s tokens and English controls", async theme => {
  localStorage.setItem(accountThemeKey(7), theme); backend(); mount("icd-seasonal", "en");
  await screen.findByTestId("icd-total");
  expect(screen.getByRole("region", { name: "Analysis filters" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Reset defaults" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Refresh statistics" })).toBeVisible();
  expect(document.querySelector(".mc-workspace")).toHaveAttribute("data-admin-theme", theme);
});

it("season uses one consistent profile while top and comparison-month scopes stay explicit", async () => {
  const calls = backend(); mount("seasonal");
  const comparison = await screen.findByRole("region", { name: "So sánh mùa" });
  expect(within(comparison).getByText("Top nhóm bệnh trong mùa đang lọc")).toBeVisible();
  expect(screen.getByText("Tháng 1 · Mùa đang lọc")).toBeVisible();
  expect(screen.getByText("Trung bình theo tháng có dữ liệu qua các năm · Mùa đang lọc")).toBeVisible();
  expect(calls.mock.calls.filter(([url]) => String(url).includes("/api/dashboard/seasonal-profile"))).toHaveLength(1);
  expect(calls.mock.calls.filter(([url]) => /disease-season-comparison|seasonal-peak|year-over-year/.test(String(url)))).toHaveLength(0);
});

it("annual trend comparison names its actual all-group all-year scope", async () => {
  const calls = backend(); mount("disease-trend-analysis");
  await screen.findByRole("region", { name: "So sánh cùng tháng qua các năm" });
  expect(screen.getByText("Tháng 1 · Toàn bộ nhóm bệnh · Không giới hạn từ/đến kỳ")).toBeVisible();
  await pickManualPeriod("Từ kỳ", "2025-01");
  await waitFor(() => expect(calls.mock.calls.some(([url]) => String(url).includes("start_period=2025-01"))).toBe(true));
  const annual = calls.mock.calls.filter(([url]) => String(url).includes("year-over-year"));
  expect(annual.length).toBeGreaterThan(0);
  expect(annual.every(([url]) => !new URL(String(url), "http://localhost").searchParams.has("start_period"))).toBe(true);
});

it("the age table action announces a jump to its revealed period chart without refetching", async () => {
  const calls = backend(); mount("age-analysis");
  const disclosure = await screen.findByRole("button", { name: "Xem số liệu · Nhóm bệnh theo độ tuổi" });
  fireEvent.click(disclosure);
  const before = calls.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Theo kỳ" }));
  const link = screen.getByRole("link", { name: "Xem biểu đồ theo kỳ: Nhóm kiểm thử A" });
  expect(link).toHaveAttribute("href", "#age-period-detail");
  expect(link.closest('[role="status"]')).not.toBeNull();
  expect(document.querySelector("#age-period-detail")).toHaveAttribute("tabindex", "-1");
  expect(calls.mock.calls.length).toBe(before);
});
