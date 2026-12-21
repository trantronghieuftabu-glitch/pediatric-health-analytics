import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Plot } from "../interface/Plot";
import { calendarRecords, donutSeries } from "../interface/chartPolicy";
import { monthlyYearSeries, type SeasonProfile } from "../analytics/SeasonOverview";
import { SeasonTimeline } from "../analytics/SeasonTimeline";
import { wholeMonthCounts } from "../analytics/WholeMonthComposition";
import { ScreenStateScope, screenStorageKey } from "../state/screenState";
import { prepareDom, backend, mount, response, selectIcdCodes } from "./backendScenario";
import { openChartData } from "./chartDetailsScenario";

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const dimensions = [{ key: "cases", label: "Số lượt" }];
const groups = Array.from({ length: 14 }, (_, index) => ({ label: `Group ${index + 1}`, cases: 100 - index }));

it("orders the whole calendar and inserts null gaps without mutating observed zeros", () => {
  const records = [{ label: "2025-03", cases: 7 }, { label: "2025-01", cases: 0 }];
  const before = JSON.stringify(records);
  expect(calendarRecords({ categoryKind: "period", records, dimensions })).toEqual([
    { label: "2025-01", cases: 0 }, { label: "2025-02", cases: null }, { label: "2025-03", cases: 7 },
  ]);
  expect(JSON.stringify(records)).toBe(before);
  const months = calendarRecords({ categoryKind: "month", records: [{ label: 12, cases: 9 }, { label: 1, cases: 0 }], dimensions });
  expect(months).toHaveLength(12);
  expect(months[1].cases).toBeNull();
  expect(months.map(row => Number(row.label))).toEqual(Array.from({ length: 12 }, (_, index) => index + 1));
});

it("shows months 1–12 and all five years in both seasonal previews and details with missing-month gaps", () => {
  const monthly = Array.from({ length: 5 }, (_, index) => 2022 + index).flatMap(year =>
    Array.from({ length: year === 2026 ? 2 : 12 }, (_, index) => ({ year, month: index + 1, case_count: index + 1 }))
      .filter(row => row.year !== 2024 || row.month !== 6));
  const data: SeasonProfile = { monthly, total_cases: 0, observed_periods: monthly.length, seasons: [], ages: [], groups: [], contrast: [], peaks: [] };
  const model = monthlyYearSeries(monthly);
  expect(model.records[5].year_2024).toBeNull();
  expect(model.records[2].year_2026).toBeNull();
  render(<SeasonTimeline data={data} season="" month={1} changeMonth={() => {}} />);
  const title = "Xu hướng số lượt bệnh theo tháng";
  const preview = screen.getByRole("table", { name: `${title} · Số liệu` });
  expect(within(preview).getAllByRole("row")).toHaveLength(13);
  expect(within(preview).getAllByRole("columnheader")).toHaveLength(6);
  expect([...preview.querySelectorAll("tbody tr")].map(row => row.firstChild!.textContent)).toEqual(Array.from({ length: 12 }, (_, index) => String(index + 1)));
  const lines = screen.getByRole("figure", { name: title }).querySelectorAll(".recharts-line-curve");
  expect(lines).toHaveLength(5);
  expect(lines[2].getAttribute("d")!.match(/M/g)).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: `Phóng to · ${title}` }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).queryByLabelText("Số nhóm bệnh")).toBeNull();
  expect(within(dialog).queryByLabelText("Sắp xếp")).toBeNull();
  expect(within(dialog).queryByLabelText("Từ kỳ")).toBeNull();
  expect(within(dialog).queryByRole("navigation", { name: "Phân trang biểu đồ" })).toBeNull();
  expect(within(dialog).queryByRole("option", { name: "50" })).toBeNull();
  const detailed = within(dialog).getByRole("table", { name: `${title} · Số liệu` });
  expect(detailed.textContent).toBe(preview.textContent);
  expect(dialog.querySelectorAll(".recharts-line-curve")).toHaveLength(5);
});

it.each([5, 8, 10])("Top %i limits actual disease categories without pagination or fake groups", limit => {
  render(<Plot title="Disease ranking" categoryKind="disease" horizontal mode="bar" records={groups} dimensions={dimensions} />);
  fireEvent.click(screen.getByRole("button", { name: "Phóng to · Disease ranking" }));
  const dialog = screen.getByRole("dialog");
  const selector = within(dialog).getByLabelText("Số nhóm bệnh");
  expect([...selector.querySelectorAll("option")].map(option => option.value)).toEqual(["5", "8", "10"]);
  fireEvent.change(selector, { target: { value: String(limit) } });
  expect(within(dialog).getByRole("table", { name: "Disease ranking · Số liệu" }).querySelectorAll("tbody tr")).toHaveLength(limit);
  expect(within(dialog).queryByRole("navigation", { name: "Phân trang biểu đồ" })).toBeNull();
});

it("four real groups remain four, while a locality control limits localities", () => {
  const { unmount } = render(<Plot title="Four groups" categoryKind="disease" mode="grouped" records={groups.slice(0, 4)} dimensions={dimensions} />);
  expect(document.querySelectorAll(".recharts-bar-rectangle")).toHaveLength(4);
  unmount();
  render(<Plot title="Localities" categoryKind="locality" horizontal mode="bar" records={groups} dimensions={dimensions} />);
  fireEvent.click(screen.getByRole("button", { name: "Phóng to · Localities" }));
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Số địa phương"), { target: { value: "5" } });
  expect(within(dialog).getByRole("table", { name: "Localities · Số liệu" }).querySelectorAll("tbody tr")).toHaveLength(5);
});

it("disease-series limits change lines, never the months on the X axis", () => {
  const series = Array.from({ length: 14 }, (_, index) => ({ key: `group_${index}`, label: `Disease ${index}` }));
  const records = [1, 2, 3].map(month => ({ label: `2025-0${month}`, ...Object.fromEntries(series.map((item, index) => [item.key, index + month])) }));
  render(<Plot title="Disease trends" categoryKind="period" seriesKind="disease" records={records} dimensions={series} />);
  fireEvent.click(screen.getByRole("button", { name: "Phóng to · Disease trends" }));
  const dialog = screen.getByRole("dialog");
  for (const count of [5, 8, 10]) {
    fireEvent.change(within(dialog).getByLabelText("Số nhóm bệnh"), { target: { value: String(count) } });
    const table = within(dialog).getByRole("table", { name: "Disease trends · Số liệu" });
    expect(table.querySelectorAll("tbody tr")).toHaveLength(3);
    expect(table.querySelectorAll("thead th")).toHaveLength(count + 1);
    expect(dialog.querySelectorAll(".recharts-line-curve")).toHaveLength(count);
  }
});

it.each([3, 5, 8, 10])("shows every one of %i supplied groups, with distinct colors and the original total", count => {
  const records = groups.slice(0, count);
  const total = records.reduce((sum, row) => sum + row.cases, 0);
  for (const dark of [false, true]) {
    const slices = donutSeries(records, "cases", dark);
    expect(slices.map(row => [row.label, row.cases])).toEqual(records.map(row => [row.label, row.cases]));
    expect(slices.reduce((sum, row) => sum + (row.share ?? 0), 0)).toBeCloseTo(100);
    expect(slices[count - 1].share).toBeCloseTo(records[count - 1].cases / total * 100);
    expect(new Set(slices.map(row => row.fill)).size).toBe(count);
  }
  render(<Plot title="Donut" mode="donut" records={records} dimensions={dimensions} />);
  expect(screen.getByRole("figure", { name: "Donut" }).querySelectorAll(".recharts-pie-sector")).toHaveLength(count);
  expect(within(screen.getByRole("list", { name: "Donut" })).getAllByRole("listitem")).toHaveLength(count);
});

it("shows all supplied donut groups in the expanded chart independently of table search", async () => {
  const before = JSON.stringify(groups);
  render(<Plot title="Donut" categoryKind="disease" mode="donut" records={groups} dimensions={dimensions} />);
  expect(screen.getByRole("figure", { name: "Donut" }).querySelectorAll(".recharts-pie-sector")).toHaveLength(14);
  fireEvent.click(screen.getByRole("button", { name: "Phóng to · Donut" }));
  const dialog = screen.getByRole("dialog");
  expect(dialog.querySelectorAll(".recharts-pie-sector")).toHaveLength(14);
  expect(within(dialog).queryByLabelText("Số nhóm bệnh")).toBeNull();
  fireEvent.change(within(dialog).getByLabelText("Tìm trong bảng dữ liệu"), { target: { value: "Group 14" } });
  expect(dialog.querySelectorAll(".recharts-pie-sector")).toHaveLength(14);
  await openChartData("Dữ liệu biểu đồ", dialog);
  expect(within(dialog).getByRole("table", { name: "Dữ liệu biểu đồ" })).toHaveTextContent("Group 14");
  expect(JSON.stringify(groups)).toBe(before);
});

it("keeps all ten groups and the genuine outside-Top remainder of the whole month", () => {
  const records = wholeMonthCounts(Array.from({ length: 10 }, (_, index) => ({ disease_group: `Disease ${index}`, case_count: 8, percentage: 8, total_cases_in_month: 100 })), "Unlisted groups")!;
  const slices = donutSeries(records, "case_count");
  expect(slices).toHaveLength(11);
  expect(slices.filter(row => row.other)).toHaveLength(1);
  expect(slices[10]).toMatchObject({ case_count: 20, percentage: 20, share: 20, other: true });
  expect(slices.reduce((sum, row) => sum + Number(row.case_count), 0)).toBe(100);
  render(<Plot title="Month" mode="donut" records={records} dimensions={[{ key: "case_count", label: "Encounters" }]} />);
  expect(screen.getByRole("figure", { name: "Month" }).querySelectorAll(".recharts-pie-sector")).toHaveLength(11);
  expect(within(screen.getByRole("list", { name: "Month" })).getAllByRole("listitem")).toHaveLength(11);
});

it("ignores obsolete saved month limits, modes and value sorting, and recovers invalid ranking limits", async () => {
  localStorage.setItem(screenStorageKey(7, "dashboard"), JSON.stringify({ version: 1, values: {
    "focus:months:limit": 50, "focus:months:sort": "value", "focus:months:mode": "treemap",
    "focus:rank:limit": 50,
  } }));
  render(<ScreenStateScope userId={7} screen="dashboard">
    <Plot title="Months" stateKey="months" categoryKind="month" seriesKind="year" records={[{ label: 12, cases: 50 }, { label: 1, cases: 1 }]} dimensions={dimensions} />
    <Plot title="Ranking" stateKey="rank" categoryKind="disease" records={groups} dimensions={dimensions} />
  </ScreenStateScope>);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Phóng to · Months" })); });
  let dialog = screen.getByRole("dialog");
  expect(within(dialog).getByLabelText("Kiểu biểu đồ")).toHaveValue("line");
  expect(within(dialog).getByRole("table", { name: "Months · Số liệu" }).querySelectorAll("tbody tr")).toHaveLength(12);
  fireEvent.click(within(dialog).getByRole("button", { name: "Đóng biểu đồ" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Phóng to · Ranking" })); });
  dialog = screen.getByRole("dialog");
  expect(within(dialog).getByLabelText("Số nhóm bệnh")).toHaveValue("10");
});

it.each(["seasonal", "age-analysis", "monthly-disease-analysis", "gender-analysis", "disease-trend-analysis", "areas"])("%s offers only 5/8/10 disease groups", async page => {
  backend(); mount(page);
  if (page === "seasonal") fireEvent.click(await screen.findByRole("tab", { name: "Nhóm bệnh" }));
  if (page === "gender-analysis") fireEvent.click(await screen.findByRole("tab", { name: "Giới tính theo nhóm bệnh" }));
  const selector = await screen.findByLabelText("Số nhóm hiển thị", { selector: "select" });
  expect([...selector.querySelectorAll("option")].map(option => option.value)).toEqual(["5", "8", "10"]);
});

it.each(["seasonal", "age", "monthly", "gender", "trend", "areas"])("ICD %s sends the chosen Top and keeps it after manual selection", async view => {
  const requests = backend();
  mount(`icd-${view}`);
  const selector = await screen.findByLabelText("Số bệnh hiển thị");
  expect(selector).toHaveValue("5");
  expect(Array.from((selector as HTMLSelectElement).options, option => option.value)).toEqual(["5", "8", "10"]);
  const queried = (predicate: (params: URLSearchParams) => boolean) => requests.mock.calls.some(([resource]) => {
    const url = new URL(String(resource), "http://localhost");
    return url.pathname === `/api/analytics/diseases/${view}` && predicate(url.searchParams);
  });
  fireEvent.change(selector, { target: { value: "10" } });
  await waitFor(() => expect(queried(params => params.get("limit") === "10" && !params.has("codes"))).toBe(true));
  expect(selector).toHaveValue("10");
  await selectIcdCodes(["G01*"]);
  await waitFor(() => expect(queried(params => params.get("codes") === "G01*" && !params.has("limit"))).toBe(true));
  expect(screen.queryByText("Phân tích ICD đã chọn")).not.toBeInTheDocument();
  expect(selector).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Bỏ chọn G01*" }));
  expect(selector).toBeEnabled();
  expect(selector).toHaveValue("10");
});

it("keeps the screen's ranked data in the expanded chart despite a previously saved Top 5", async () => {
  localStorage.setItem(screenStorageKey(7, "dashboard"), JSON.stringify({ version: 1, values: { "focus:rank:limit": 5 } }));
  render(<ScreenStateScope userId={7} screen="dashboard">
    <Plot title="Ranking" stateKey="rank" categoryKind="disease" scopeIsFinal mode="bar" horizontal records={groups.slice(0, 10)} dimensions={dimensions} />
  </ScreenStateScope>);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Phóng to · Ranking" })));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).queryByLabelText("Số nhóm bệnh")).not.toBeInTheDocument();
  expect(within(dialog).getByRole("table", { name: "Ranking · Số liệu" }).querySelectorAll("tbody tr")).toHaveLength(10);
});
