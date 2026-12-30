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

it("season keeps its only shared filter with reset and refresh before the active tab", async () => {
  const calls = backend(); mount("seasonal");
  const filter = await screen.findByRole("region", { name: "Bộ lọc phân tích" });
  expect(within(filter).getAllByRole("combobox")).toEqual([screen.getByLabelText("Mùa")]);
  const seasonActions = within(filter.querySelector(".mc-analysis-filter-actions")!).getAllByRole("button");
  expect(seasonActions.map(button => button.textContent)).toEqual(["Đặt lại mặc định", "Làm mới số liệu", "Báo biểu tổng hợp"]);
  expect(document.querySelector(".mc-pdf-workspace-actions")).toBeNull();
  const card = await screen.findByRole("region", { name: "Tổng lượt và tỷ trọng theo mùa" });
  expect(filter.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const toolbar = card.querySelector(".mc-chart-toolbar")!;
  expect(within(toolbar as HTMLElement).getByRole("combobox")).toBeVisible();
  expect(within(toolbar as HTMLElement).getByRole("button", { name: /Phóng to/ })).toBeVisible();
  const before = calls.mock.calls.filter(([url]) => String(url).includes("seasonal-profile")).length;
  fireEvent.click(within(filter).getByRole("button", { name: "Làm mới số liệu" }));
  await waitFor(() => expect(calls.mock.calls.filter(([url]) => String(url).includes("seasonal-profile"))).toHaveLength(before + 1));
  fireEvent.change(screen.getByLabelText("Mùa"), { target: { value: "Mùa khô" } });
  await waitFor(() => expect(calls.mock.calls.some(([url]) => String(url).includes("season=M%C3%B9a+kh%C3%B4"))).toBe(true));
  fireEvent.click(within(filter).getByRole("button", { name: "Đặt lại mặc định" }));
  expect(screen.getByLabelText("Mùa")).toHaveValue("");
});

const pages = ["seasonal", "age-analysis", "monthly-disease-analysis", "gender-analysis", "disease-trend-analysis", "areas",
  "icd-seasonal", "icd-age", "icd-monthly", "icd-gender", "icd-trend", "icd-areas"];

it.each(pages.filter(page => page !== "seasonal"))("%s uses the approved filter/KPI/chart/table order and refresh still reads the API", async page => {
  const calls = backend(); mount(page);
  const filter = await screen.findByRole("region", { name: "Bộ lọc phân tích" });
  await waitFor(() => expect(document.querySelector(".mc-chart-data")).not.toBeNull());
  expect(screen.getAllByRole("region", { name: "Bộ lọc phân tích" })).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: "Đặt lại mặc định" })).toHaveLength(1);
  expect(within(filter.querySelector("header")!).getByRole("button", { name: "Đặt lại mặc định" })).toBeVisible();
  const refresh = within(filter.querySelector("header")!).getByRole("button", { name: "Làm mới số liệu" });
  const actions = within(filter.querySelector(".mc-analysis-filter-actions")!).getAllByRole("button");
  expect(actions.map(button => button.textContent)).toEqual(["Đặt lại mặc định", "Làm mới số liệu", "Báo biểu tổng hợp"]);
  expect(document.querySelector(".mc-pdf-workspace-actions")).toBeNull();
  expect(filter.querySelector("footer")).toBeNull();
  expect(filter.querySelector(".mc-analysis-filter-footer")).toBeNull();
  const pageRoot = document.querySelector(".mc-analytics-page")!;
  const summaries = [...pageRoot.querySelectorAll(".mc-analysis-summary")];
  const charts = [...pageRoot.querySelectorAll(".mc-analytics-chart-panel")];
  const table = pageRoot.querySelector(".mc-chart-data")!;
  expect(summaries.length).toBeGreaterThan(0); expect(charts.length).toBeGreaterThan(0);
  for (const kpi of summaries) expect(kpi.compareDocumentPosition(charts[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(charts[0].compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  if (page.startsWith("icd-")) {
    expect(screen.getByLabelText("Số bệnh hiển thị")).toHaveValue("5");
    expect(summaries[0].nextElementSibling).toBe(charts[0]);
    expect(screen.queryByText(/^Tổng quan · Top \d+$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/cùng số lượt xếp theo mã ICD/)).not.toBeInTheDocument();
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
  if (page === "monthly-disease-analysis") {
    const top = screen.getByLabelText("Số nhóm hiển thị", { selector: "select" });
    fireEvent.change(top, { target: { value: "8" } });
    expect(top).toHaveValue("8");
    fireEvent.click(screen.getByRole("tab", { name: "So sánh với tháng trước" }));
    fireEvent.click(within(filter).getByRole("button", { name: "Đặt lại mặc định" }));
    expect(await screen.findByLabelText("Số nhóm hiển thị", { selector: "select" })).toHaveValue("10");
    expect(screen.getByRole("tab", { name: "Phân bố nhóm bệnh" })).toHaveAttribute("aria-selected", "true");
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
  fireEvent.click(within(filter).getByRole("button", { name: "Đặt lại mặc định" }));
  await waitFor(() => {
    const restored = screen.getByRole("region", { name: "Bộ lọc phân tích" }).querySelectorAll<HTMLInputElement | HTMLSelectElement>('input[type="month"],input[type="number"],select')[position];
    expect(restored.value).toBe(initial);
  });
});

it("gender loads only the active scope and restores independent year and period choices", async () => {
  const calls = backend(); mount("gender-analysis");
  const panel = await screen.findByRole("tabpanel", { name: "Phân bố giới tính" });
  await waitFor(() => expect(within(panel).getByLabelText("Kỳ dữ liệu")).toHaveTextContent("2025-04"));
  expect(screen.queryByLabelText("Số nhóm hiển thị")).toBeNull();
  expect(calls.mock.calls.some(([url]) => String(url).includes("disease-by-gender?"))).toBe(false);
  fireEvent.change(within(panel).getByLabelText("Phạm vi"), { target: { value: "year" } });
  fireEvent.change(within(panel).getByLabelText("Năm"), { target: { value: "2025" } });
  await waitFor(() => expect(calls.mock.calls.some(([url]) => String(url).includes("cases-by-gender?") && String(url).includes("year=2025"))).toBe(true));
  const groupTab = screen.getByRole("tab", { name: "Giới tính theo nhóm bệnh" });
  fireEvent.keyDown(screen.getByRole("tab", { name: "Phân bố giới tính" }), { key: "ArrowRight" });
  expect(groupTab).toHaveFocus();
  expect(screen.getByLabelText("Phạm vi")).toHaveValue("period");
  await waitFor(() => expect(screen.getByLabelText("Kỳ dữ liệu")).toHaveTextContent("2025-04"));
  fireEvent.change(screen.getByLabelText("Kỳ dữ liệu"), { target: { value: "2025-04" } });
  await waitFor(() => {
    expect(calls.mock.calls.some(([url]) => String(url).includes("cases-by-gender?") && String(url).includes("year=2025"))).toBe(true);
    expect(calls.mock.calls.some(([url]) => String(url).includes("disease-by-gender?") && String(url).includes("period=2025-04"))).toBe(true);
  });
  fireEvent.click(screen.getByRole("tab", { name: "Phân bố giới tính" }));
  await waitFor(() => expect(screen.getByLabelText("Năm")).toHaveValue("2025"));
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
  fireEvent.click(await screen.findByRole("tab", { name: "Nhóm bệnh" }));
  const comparison = await screen.findByRole("region", { name: "So sánh mùa" });
  expect(within(comparison).getByText("Top nhóm bệnh trong mùa đang lọc")).toBeVisible();
  expect(screen.getByText("Trung bình theo tháng có dữ liệu qua các năm.")).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: "Theo thời gian" }));
  expect(screen.getByLabelText("Tháng so sánh")).toHaveValue("1");
  expect(calls.mock.calls.filter(([url]) => String(url).includes("/api/dashboard/seasonal-profile"))).toHaveLength(1);
  expect(calls.mock.calls.filter(([url]) => /disease-season-comparison|seasonal-peak|year-over-year/.test(String(url)))).toHaveLength(0);
});

it("annual trend comparison names its actual all-group all-year scope", async () => {
  const calls = backend(); mount("disease-trend-analysis");
  await screen.findByRole("button", { name: "Từ kỳ" });
  await pickManualPeriod("Từ kỳ", "2025-01");
  await waitFor(() => expect(calls.mock.calls.some(([url]) => String(url).includes("start_period=2025-01"))).toBe(true));
  fireEvent.click(screen.getByRole("tab", { name: "Cùng tháng qua các năm" }));
  expect(await screen.findByText("Dùng mọi năm có số liệu cho tháng đã chọn.")).toBeVisible();
  expect(screen.queryByLabelText("Từ kỳ")).toBeNull();
  await waitFor(() => expect(calls.mock.calls.some(([url]) => String(url).includes("year-over-year"))).toBe(true));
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
