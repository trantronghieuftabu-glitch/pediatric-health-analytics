import { openChartData } from "./chartDetailsScenario";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { assignLineInks, chartLabel, palette, Plot } from "../interface/Plot";
import { backend, mount, prepareDom, response } from "./backendScenario";
import { wholeMonthCounts, WholeMonthComposition } from "../analytics/WholeMonthComposition";

beforeEach(prepareDom);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(["vi", "en"])("Dashboard removes the coverage panel while retaining its charts and data requests (%s)", async (language) => {
  const requests = backend();
  mount("dashboard", language);
  await screen.findByRole("figure", { name: language === "vi" ? "Lượt bệnh viện theo năm" : "Hospital encounters by year" });
  expect(screen.queryByRole("region", { name: /Dữ liệu đang hiển thị|Current data coverage/ })).toBeNull();
  expect(screen.queryByText("Kỳ gần nhất trong dữ liệu")).toBeNull();
  expect(document.querySelector(".mc-dashboard-context")).toBeNull();
  expect(screen.getByRole("figure", { name: "Top groups" })).toBeInTheDocument();
  expect(requests.mock.calls.some(([url]) => String(url).startsWith("/api/dashboard/overview"))).toBe(true);
});

it("age hints leave empty inputs unfiltered and preserve an explicitly entered zero", async () => {
  const requests = backend();
  mount("age-analysis");
  await screen.findByRole("heading", { name: "Nhóm bệnh theo độ tuổi" });
  const lower = screen.getByLabelText("Từ tháng tuổi") as HTMLInputElement;
  const upper = screen.getByLabelText("Đến tháng tuổi") as HTMLInputElement;
  expect(lower).toHaveAttribute("placeholder", "VD: 0");
  expect(upper).toHaveAttribute("placeholder", "VD: 12");
  expect(lower.value).toBe("");
  expect(upper.value).toBe("");
  const queries = () => requests.mock.calls.map(([url]) => new URL(String(url), "http://localhost")).filter((url) => url.pathname === "/api/dashboard/cases-by-age-range");
  expect(queries().length).toBeGreaterThan(0);
  expect(queries().every((url) => !url.searchParams.has("min_month_age") && !url.searchParams.has("max_month_age"))).toBe(true);
  fireEvent.change(lower, { target: { value: "0" } });
  fireEvent.change(upper, { target: { value: "12" } });
  await waitFor(() => expect(queries().some((url) => url.searchParams.get("min_month_age") === "0" && url.searchParams.get("max_month_age") === "12")).toBe(true));
  // Revisit the unfiltered query after the fresh-cache window: revalidation must omit both bounds.
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_001);
  fireEvent.change(lower, { target: { value: "" } });
  fireEvent.change(upper, { target: { value: "" } });
  await waitFor(() => expect(queries().at(-1)!.searchParams.has("min_month_age")).toBe(false));
  expect(queries().at(-1)!.searchParams.has("max_month_age")).toBe(false);
  expect(lower.value).toBe("");
  expect(upper.value).toBe("");
});

it("age summary retains the exact total and updates the range, period and actual returned group count", async () => {
  const requests = backend((url) => {
    if (url.pathname === "/api/dashboard/cases-by-age-range")
      return response({ total_cases: url.searchParams.get("period") ? 1234 : 257764 });
    if (url.pathname === "/api/dashboard/disease-by-age-range")
      return response(Array.from({ length: url.searchParams.get("limit") === "5" ? 3 : 10 }, (_, index) => ({ disease_group: `Age group ${index + 1}`, case_count: index + 1 })));
  });
  mount("age-analysis");
  let summary = await screen.findByLabelText("Tóm tắt khoảng tuổi");
  expect(summary).toHaveTextContent("257.764");
  expect(summary).toHaveTextContent("Toàn bộ khoảng tuổi");
  expect(summary).toHaveTextContent("Tất cả kỳ");
  await waitFor(() => expect(summary).toHaveTextContent("10 nhóm"));
  expect(document.querySelector(".mc-age-study .mc-total")).toBeNull();
  fireEvent.change(screen.getByLabelText("Từ tháng tuổi"), { target: { value: "0" } });
  fireEvent.change(screen.getByLabelText("Đến tháng tuổi"), { target: { value: "12" } });
  fireEvent.change(screen.getByLabelText("Kỳ dữ liệu"), { target: { value: "2025-04" } });
  fireEvent.change(screen.getByLabelText("Số nhóm hiển thị", { selector: "select" }), { target: { value: "5" } });
  summary = await screen.findByLabelText("Tóm tắt khoảng tuổi");
  expect(summary).toHaveTextContent("1.234");
  expect(summary).toHaveTextContent("0 – 12 tháng");
  expect(summary).toHaveTextContent("Kỳ 2025-04");
  await waitFor(() => expect(summary).toHaveTextContent("3 nhóm"));
  expect(summary).not.toHaveTextContent("257.764");
  const query = new URL(String(requests.mock.calls.filter(([url]) => String(url).startsWith("/api/dashboard/disease-by-age-range")).at(-1)![0]), "http://localhost");
  expect(query.searchParams.get("min_month_age")).toBe("0");
  expect(query.searchParams.get("max_month_age")).toBe("12");
  expect(query.searchParams.get("limit")).toBe("5");
  expect(query.searchParams.get("period")).toBe("2025-04");
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it.each([
  ["0", "", "Từ 0 tháng"],
  ["", "12", "Đến 12 tháng"],
  ["0", "0", "0 – 0 tháng"],
])("age summary describes an inclusive or one-sided interval (%s, %s)", async (lower, upper, expected) => {
  backend(); mount("age-analysis");
  await screen.findByLabelText("Tóm tắt khoảng tuổi");
  fireEvent.change(screen.getByLabelText("Từ tháng tuổi"), { target: { value: lower } });
  fireEvent.change(screen.getByLabelText("Đến tháng tuổi"), { target: { value: upper } });
  expect(await screen.findByLabelText("Tóm tắt khoảng tuổi")).toHaveTextContent(expected);
});

it("age summary keeps an empty result truthful instead of showing the requested Top N", async () => {
  backend((url) => url.pathname === "/api/dashboard/cases-by-age-range" ? response({ total_cases: 0 }) : url.pathname === "/api/dashboard/disease-by-age-range" ? response([]) : undefined);
  mount("age-analysis");
  const summary = await screen.findByLabelText("Tóm tắt khoảng tuổi");
  expect(within(summary).getByText("0", { selector: "dd" })).toBeVisible();
  await waitFor(() => expect(summary).toHaveTextContent("0 nhóm"));
  expect(summary).not.toHaveTextContent("10 nhóm");
});

it("compact ranking offers a bounded detail dialog instead of expanding the page", async () => {
  const records = Array.from({ length: 64 }, (_, index) => ({ label: `Group ${index + 1}`, cases: 100 - index }));
  render(<div className="mc-app"><Plot title="Ranking" horizontal mode="bar" records={records} dimensions={[{ key: "cases", label: "Encounters" }]} /></div>);
  expect(screen.getByRole("cell", { name: "Group 10" })).toBeInTheDocument();
  expect(screen.queryByRole("cell", { name: "Group 11" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Xem đủ/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Phóng to · Ranking" }));
  const dialog = screen.getByRole("dialog", { name: "Ranking" });
  fireEvent.change(within(dialog).getByLabelText("Tìm trong biểu đồ"), { target: { value: "Group 64" } });
  await openChartData("Dữ liệu biểu đồ", dialog);
  const table = within(dialog).getByRole("table", { name: "Dữ liệu biểu đồ" });
  expect(within(table).getByText("Group 64")).toBeVisible();
  expect(within(table).getByText("37")).toBeVisible();
  fireEvent.click(within(dialog).getByRole("button", { name: "Đóng biểu đồ" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("cell", { name: "Group 11" })).toBeNull();
});

it("missing chart observations remain distinct from measured zero", () => {
  render(<div className="mc-app"><Plot title="Observations" horizontal records={[{ label: "Missing", cases: null }, { label: "Observed zero", cases: 0 }]} dimensions={[{ key: "cases", label: "Encounters" }]} /></div>);
  expect(screen.getByRole("row", { name: "Missing —" })).toBeInTheDocument();
  expect(within(screen.getByRole("row", { name: "Observed zero 0" })).getByRole("cell", { name: "0" })).toBeInTheDocument();
});

it("monthly composition shows Backend percentages of the whole month without normalizing Top K to 100 percent", async () => {
  const requests = backend((url) => url.pathname === "/api/dashboard/disease-percentage-by-month"
    ? response([{ disease_group: "A", case_count: 12, percentage: 12, total_cases_in_month: 100 }, { disease_group: "B", case_count: 8, percentage: 8, total_cases_in_month: 100 }])
    : undefined);
  mount("monthly-disease-analysis");
  const chart = await screen.findByRole("figure", { name: "Monthly composition" });
  expect(within(chart).getByRole("cell", { name: "12%" })).toBeVisible();
  expect(within(chart).getByRole("cell", { name: "8%" })).toBeVisible();
  expect(within(chart).queryByRole("cell", { name: "60%" })).toBeNull();
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it("the monthly donut includes unlisted encounters and preserves Backend shares without another request", async () => {
  const rows = [{ disease_group: "A", case_count: 12, percentage: 12, total_cases_in_month: 100 }, { disease_group: "B", case_count: 8, percentage: 8, total_cases_in_month: 100 }];
  const before = JSON.stringify(rows);
  const requests = backend((url) => url.pathname === "/api/dashboard/disease-percentage-by-month" ? response(rows) : undefined);
  mount("monthly-disease-analysis");
  const select = await screen.findByLabelText("Kiểu biểu đồ · Tỷ trọng tháng");
  const count = requests.mock.calls.length;
  fireEvent.change(select, { target: { value: "donut" } });
  const legend = within(screen.getByRole("list", { name: "Tỷ trọng các nhóm bệnh" }));
  expect(legend.getByText("Khác (ngoài Top)")).toBeVisible();
  expect(legend.getByText("80%")).toBeVisible();
  expect(legend.getByText("12%")).toBeVisible();
  expect(legend.getByText("8%")).toBeVisible();
  expect(requests.mock.calls.length).toBe(count);
  expect(JSON.stringify(rows)).toBe(before);
  expect(wholeMonthCounts(rows, "Other")!.reduce((sum, row) => sum + Number(row.case_count), 0)).toBe(100);
});

it("monthly donut is unavailable without a consistent denominator instead of normalizing Top K", () => {
  const rows = [{ disease_group: "A", case_count: 12, percentage: 12 }];
  expect(wholeMonthCounts(rows, "Other")).toBeUndefined();
  expect(wholeMonthCounts([{ ...rows[0], total_cases_in_month: 10 }], "Other")).toBeUndefined();
  render(<div className="mc-app"><WholeMonthComposition records={rows} /></div>);
  expect(screen.getByRole("option", { name: "Biểu đồ tròn" })).toBeDisabled();
  expect(screen.getByRole("cell", { name: "12%" })).toBeInTheDocument();
});

it("monthly KPIs use observed source months and defer the comparison request to its tab", async () => {
  const requests = backend(url => {
    if (url.pathname === "/api/dashboard/summary-card") return response({ period: "2025-04", previous_period: "2025-03",
      total_cases: 12, previous_month_cases: 0, change_percent: 100 });
    if (url.pathname === "/api/dashboard/periods") return response([{ period: "2025-04" }]);
    if (url.pathname === "/api/dashboard/monthly-comparison") return response([{ disease_group: "A", current_cases: 12, previous_cases: null }]);
  });
  mount("monthly-disease-analysis");
  await waitFor(() => expect(screen.getAllByRole("definition").map(value => value.textContent)).toEqual(["12", "—", "—"]));
  const comparisons = () => requests.mock.calls.filter(([url]) => String(url).includes("/monthly-comparison?"));
  expect(comparisons()).toHaveLength(0);
  fireEvent.click(screen.getByRole("tab", { name: "So sánh với tháng trước" }));
  await openChartData("So sánh với tháng trước");
  expect(within(screen.getByRole("table", { name: "Monthly change" })).getAllByRole("cell")[2]).toHaveTextContent("—");
  expect(comparisons()).toHaveLength(1);
  expect(String(comparisons()[0][0])).toContain("rank_by=current");
});

it("Dashboard opens with ranked bars and keeps the optional donut explicitly scoped to displayed groups", async () => {
  const requests = backend();
  mount();
  const choice = await screen.findByLabelText("Kiểu biểu đồ · Top nhóm bệnh");
  expect(choice).toHaveValue("bars");
  expect(screen.queryByText("Tỷ trọng trong các nhóm đang hiển thị.")).toBeNull();
  const requestCount = requests.mock.calls.length;
  fireEvent.change(choice, { target: { value: "donut" } });
  expect(screen.getByText("Tỷ trọng tính trên tổng lượt của Top 8.")).toBeVisible();
  expect(choice).toHaveValue("donut");
  expect(requests.mock.calls.length).toBe(requestCount);
});

it("Dashboard switches line/area and annual columns/line without another request", async () => {
  const requests = backend();
  mount();
  const periodView = await screen.findByLabelText("Kiểu biểu đồ · Lượt bệnh viện theo kỳ");
  const yearsView = screen.getByLabelText("Kiểu biểu đồ · Lượt bệnh viện theo năm");
  expect(periodView).toHaveValue("line");
  expect(yearsView).toHaveValue("column");
  const count = requests.mock.calls.length;
  fireEvent.change(periodView, { target: { value: "area" } });
  await waitFor(() => expect(screen.getByRole("figure", { name: "Lượt bệnh viện theo kỳ" }).querySelector(".recharts-area")).not.toBeNull());
  fireEvent.change(yearsView, { target: { value: "line" } });
  await waitFor(() => expect(screen.getByRole("figure", { name: "Lượt bệnh viện theo năm" }).querySelector(".recharts-line")).not.toBeNull());
  expect(requests.mock.calls.length).toBe(count);
});

it("seasonal distribution retains the same values in packed bubbles and Treemap", async () => {
  const requests = backend();
  mount("seasonal");
  fireEvent.click(await screen.findByRole("tab", { name: "Nhóm bệnh" }));
  const select = await screen.findByLabelText("Kiểu biểu đồ · Phân bố nhóm bệnh theo mùa");
  expect(select).toHaveValue("horizontal");
  fireEvent.change(select, { target: { value: "packed-bubble" } });
  const figure = screen.getByRole("figure", { name: "Phân bố nhóm bệnh theo mùa" });
  await waitFor(() => expect(figure.querySelector("circle")).not.toBeNull());
  const cellsBefore = within(figure).getAllByRole("cell").map((cell) => cell.textContent);
  const count = requests.mock.calls.length;
  fireEvent.change(select, { target: { value: "treemap" } });
  expect(within(screen.getByRole("figure", { name: "Phân bố nhóm bệnh theo mùa" })).getAllByRole("cell")
    .map(cell => cell.textContent?.replace(/ lượt$/, ""))).toEqual(cellsBefore);
  expect(requests.mock.calls.length).toBe(count);
});

it("treemap keeps zero and missing observations distinguishable and labels real tiles", async () => {
  const records = [{ label: "Positive", cases: 12 }, { label: "Missing", cases: null }, { label: "Observed zero", cases: 0 }];
  const before = JSON.stringify(records);
  render(<div className="mc-app"><Plot mode="treemap" title="Treemap values" records={records} dimensions={[{ key: "cases", label: "Lượt" }]} /></div>);
  expect(screen.getByRole("row", { name: "Missing —" })).toBeInTheDocument();
  expect(screen.getByRole("row", { name: "Observed zero 0" })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("figure", { name: "Treemap values" }).querySelector(".recharts-treemap-depth-1 title")?.textContent).toBe("Positive · 12"));
  expect(screen.getByRole("figure", { name: "Treemap values" }).querySelector("svg")?.textContent).not.toContain("undefined");
  expect(JSON.stringify(records)).toBe(before);
});

it("a trend legend hides only the chosen visual series and restores it without changing observations", async () => {
  const records = [{ label: "2025-01", a: 5, b: null }, { label: "2025-02", a: 7, b: 3 }];
  const before = JSON.stringify(records);
  render(<div className="mc-app"><Plot title="Interactive trends" records={records}
    dimensions={[{ key: "a", label: "Viêm phổi" }, { key: "b", label: "Hen" }]} /></div>);
  const legend = await screen.findByRole("button", { name: "Viêm phổi" });
  expect(legend).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(legend);
  expect(legend).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("button", { name: "Hen" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(legend);
  expect(legend).toHaveAttribute("aria-pressed", "true");
  expect(JSON.stringify(records)).toBe(before);
});

it("line encodings avoid known color collisions and survive focus, reorder and added groups", () => {
  const names = ["Viêm phổi", "Sốt xuất huyết", "Tay chân miệng", "Nhiễm khuẩn hô hấp"];
  const registry = assignLineInks(names, new Map());
  expect(new Set(names.map((name) => registry.get(name)!.color)).size).toBe(names.length);
  const original = JSON.stringify([...registry]);
  assignLineInks([names[2]], registry);
  assignLineInks([...names].reverse(), registry);
  expect(JSON.stringify([...registry])).toBe(original);
  const extra = Array.from({ length: palette.length + 2 }, (_, i) => `Additional ${i}`);
  assignLineInks(extra, registry);
  expect([...registry.values()].some((ink) => ink.dash)).toBe(true);
  expect(new Set([...registry.values()].map((ink) => `${ink.color}/${ink.dash}`)).size).toBe(registry.size);
  for (const [name, ink] of JSON.parse(original)) expect(registry.get(name)).toEqual(ink);
});

it("the workspace typography boundary is absent from Login", async () => {
  backend();
  mount();
  await screen.findByRole("heading", { name: "Tổng quan", level: 1 });
  expect(document.querySelector(".mc-workspace")).toHaveAttribute("data-page", "dashboard");
  cleanup();
  backend((url) => url.pathname === "/api/auth/me" ? response({ detail: "Not authenticated" }, 401) : undefined);
  mount();
  await screen.findByLabelText("Tên đăng nhập");
  expect(document.querySelector(".mc-workspace")).toBeNull();
});

it("Forecast grouped bars identify the historical comparison and prediction without connecting diseases or labeling forecasts as actuals", async () => {
  backend();
  mount("forecast");
  const figure = await screen.findByRole("figure", { name: "So sánh dự đoán" });
  expect(await within(figure).findByText("Kỳ trước")).toBeVisible();
  expect(within(figure).getByText("Dự báo")).toBeVisible();
  expect(within(figure).queryByText("Thực tế")).toBeNull();
  expect(figure.querySelectorAll(".recharts-bar")).toHaveLength(2);
  expect(figure.querySelector(".recharts-line-curve")).toBeNull();
});

it("chart labels choose the current language without stripping Vietnamese compound names", () => {
  const full = "Các bệnh viêm phổi - Pneumonia";
  expect(chartLabel(full, "vi")).toBe("Các bệnh viêm phổi");
  expect(chartLabel(full, "en")).toBe("Pneumonia");
  expect(chartLabel("Viêm tai - mũi - họng", "vi")).toBe("Viêm tai - mũi - họng");
  render(<div className="mc-app"><Plot title="Localized ranking" horizontal records={[{ label: full, cases: 12 }]} dimensions={[{ key: "cases", label: "Lượt" }]} /></div>);
  expect(screen.getByRole("cell", { name: "Các bệnh viêm phổi" })).toHaveAttribute("title", full);
});

it.each(["grouped", "stacked"] as const)("%s comparisons preserve both observed series and their source values", async (mode) => {
  const records = [{ label: "Group A", dry: 12, rainy: 8 }, { label: "Group B", dry: null, rainy: 0 }];
  const before = JSON.stringify(records);
  render(<div className="mc-app"><Plot title="Observed comparison" mode={mode} records={records} dimensions={[{ key: "dry", label: "Mùa khô" }, { key: "rainy", label: "Mùa mưa" }]} /></div>);
  const figure = screen.getByRole("figure", { name: "Observed comparison" });
  expect(await within(figure).findByText("Mùa khô")).toBeVisible();
  expect(within(figure).getByText("Mùa mưa")).toBeVisible();
  expect(JSON.stringify(records)).toBe(before);
});
