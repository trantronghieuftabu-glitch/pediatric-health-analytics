import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { backend, countResult, mount, prepareDom, response } from "./backendScenario";
import { openChartData } from "./chartDetailsScenario";

beforeEach(prepareDom);
beforeAll(async () => { await import("../dashboard/Dashboard"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const chartTables = [
  ["dashboard", "Lượt bệnh viện theo kỳ", "Periods"],
  ["dashboard", "Lượt bệnh viện theo năm", "Years"],
  ["dashboard", "Kết quả dự đoán đã lưu", "Kết quả dự đoán đã lưu"],
  ["seasonal", "Chi tiết nhóm bệnh trong mùa", "Chi tiết nhóm bệnh trong mùa"],
  ["seasonal", "Tháng có số lượt trung bình lớn nhất", "Tháng có số lượt trung bình lớn nhất"],
  ["age-analysis", "Nhóm bệnh theo độ tuổi", "Age observations"],
  ["monthly-disease-analysis", "So sánh với tháng trước", "Monthly change"],
  ["gender-analysis", "Phân bố giới tính", "Gender totals"],
  ["gender-analysis", "Giới tính theo nhóm bệnh", "Disease gender"],
  ["disease-trend-analysis", "Xu hướng theo kỳ", "Trend observations"],
  ["areas", "Lượt bệnh viện theo địa phương", "Regional records"],
  ["forecast", "Lượt bệnh viện trước và sau dự báo", "Nhóm dự đoán"],
  ["reports", "Bảng báo cáo", "Bảng báo cáo"],
];

it.each(chartTables)("%s: %s starts collapsed and toggles without refetch or lost search", async (page, label, title) => {
  const requests = backend(); mount(page);
  if (page === "seasonal") fireEvent.click(await screen.findByRole("tab", { name: "Nhóm bệnh" }));
  if (page === "monthly-disease-analysis" || page === "gender-analysis" && label === "Giới tính theo nhóm bệnh") {
    fireEvent.click(await screen.findByRole("tab", { name: label }));
  }
  const button = await screen.findByRole("button", { name: `Xem số liệu · ${label}` });
  expect(button).toHaveAttribute("type", "button");
  expect(button).toHaveAttribute("aria-expanded", "false");
  const panel = document.getElementById(button.getAttribute("aria-controls")!)!;
  expect(panel).toHaveAttribute("hidden");
  expect(screen.queryByRole("table", { name: title })).toBeNull();
  await waitFor(() => expect(screen.queryAllByText("Đang tải dữ liệu…")).toHaveLength(0));
  const count = requests.mock.calls.length;
  fireEvent.click(button);
  expect(screen.getByRole("table", { name: title })).toBeVisible();
  expect(panel).not.toHaveAttribute("hidden");
  const search = screen.getByLabelText(`Tìm trong ${title}`);
  fireEvent.change(search, { target: { value: "no-match" } });
  fireEvent.click(button);
  expect(button).toHaveTextContent("Xem số liệu");
  expect(search).not.toBeVisible();
  fireEvent.click(button);
  expect(search).toHaveValue("no-match");
  expect(button).toHaveTextContent("Thu gọn số liệu");
  expect(requests.mock.calls.length).toBe(count);
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it("a large detail table keeps sort, page size and current page across collapse, and exports every filtered row", async () => {
  const rows = Array.from({ length: 64 }, (_, index) => ({ name: `Group ${String(index + 1).padStart(2, "0")}`, cases: 64 - index }));
  let exported: Blob | undefined;
  const revoke = vi.fn();
  const OriginalURL = URL;
  vi.stubGlobal("URL", class extends OriginalURL {
    static createObjectURL(blob: Blob) { exported = blob; return "blob:details-export"; }
    static revokeObjectURL = revoke;
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  render(<div className="mc-workspace"><ChartDataDetails title="Long series">
    <RecordGrid title="Long series" records={rows} columns={[{ key: "name", label: "Nhóm" }, { key: "cases", label: "Lượt" }]} />
  </ChartDataDetails></div>);
  expect(screen.queryByRole("table")).toBeNull();
  const toggle = await openChartData("Long series");
  const table = screen.getByRole("table");
  expect(within(table).getAllByRole("row")).toHaveLength(21);
  fireEvent.change(screen.getByLabelText("Long series · Số dòng mỗi trang"), { target: { value: "10" } });
  fireEvent.click(within(table).getByRole("button", { name: "Lượt" }));
  fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));
  expect(within(table).getAllByRole("row")[1]).toHaveTextContent("Group 54");
  fireEvent.click(toggle); fireEvent.click(toggle);
  expect(screen.getByLabelText("Long series · Số dòng mỗi trang")).toHaveValue("10");
  expect(within(table).getAllByRole("row")).toHaveLength(11);
  expect(within(table).getAllByRole("row")[1]).toHaveTextContent("Group 54");
  expect(within(table).getByRole("columnheader", { name: "Lượt" })).toHaveAttribute("aria-sort", "ascending");
  fireEvent.change(screen.getByLabelText("Tìm trong Long series"), { target: { value: "Group" } });
  fireEvent.click(screen.getByRole("button", { name: "CSV" }));
  const content = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsText(exported!);
  });
  expect(content.split("\r\n")).toHaveLength(65);
  expect(content).toContain('"Group 01","64"');
  expect(content).toContain('"Group 64","1"');
  await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:details-export"));
});

it.each([
  ["users", "Danh sách tài khoản"],
  ["parent-disease-eligibility", "Count disease policies"],
  ["areas", "Backend local risks"],
])("standalone %s table stays visible and bounded", async (page, title) => {
  backend(); mount(page);
  const table = await screen.findByRole("table", { name: title });
  expect(table).toBeVisible();
  expect(table.closest(".mc-chart-data")).toBeNull();
  expect(within(table).getAllByRole("row").length).toBeLessThanOrEqual(21);
  expect(screen.getByLabelText(`${title} · Số dòng mỗi trang`)).toBeVisible();
});

it("keeps the medical topics table bounded while using only the server pagination", async () => {
  backend(); mount("medical-knowledge");
  const table = await screen.findByRole("table", { name: "Danh sách chủ đề" });
  expect(table).toBeVisible();
  expect(table.closest(".mc-chart-data")).toBeNull();
  expect(within(table).getAllByRole("row").length).toBeLessThanOrEqual(21);
  expect(screen.getAllByRole("navigation", { name: "Phân trang" })).toHaveLength(1);
});

it("Forecast age-detail actions remain available after revealing the chart data", async () => {
  const requests = backend(); mount("forecast");
  await openChartData("Lượt bệnh viện trước và sau dự báo");
  fireEvent.click(screen.getByRole("button", { name: "Theo độ tuổi" }));
  expect(screen.getByRole("table", { name: "Chi tiết dự đoán theo tuổi" })).toBeVisible();
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it("Forecast age detail distinguishes a real zero from an unsupported prediction in the table and CSV", async () => {
  const group = {
    forecast_period: "2025-05", disease_group: "Nhóm kiểm thử A", previous_cases: 5,
    predicted_cases: 0, change_percent: null, trend: "Ổn định", risk_level: "Thấp",
  };
  backend(url => url.pathname === "/api/forecast/results" ? response([
    { ...group, age_group: "1-5 tuổi" },
    { ...group, age_group: "Dưới 1 tuổi", trend: "Không thể dự đoán" },
  ]) : undefined);
  let exported: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation(blob => {
    exported = blob as Blob;
    return "blob:forecast-detail";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  mount("forecast");
  await openChartData("Lượt bệnh viện trước và sau dự báo");
  fireEvent.click(screen.getByRole("button", { name: "Theo độ tuổi" }));
  const table = screen.getByRole("table", { name: "Chi tiết dự đoán theo tuổi" });
  expect(within(table).getAllByRole("row").slice(1).map(row => within(row).getAllByRole("cell").at(-1)?.textContent))
    .toEqual(["0", "Không thể dự đoán"]);
  fireEvent.click(within(table.closest(".mc-records") as HTMLElement).getByRole("button", { name: "CSV" }));
  const csv = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsText(exported!);
  });
  expect(csv).toContain('"1-5 tuổi","5","0"');
  expect(csv).toContain('"Dưới 1 tuổi","5","Không thể dự đoán"');
});

it("Forecast renders localized numeric evaluation for a historical period while current results are stale", async () => {
  const requests = backend(url => {
    if (url.pathname === "/api/forecast/data-status")
      return response({ status: "stale", latest_source_period: "2025-05", next_forecast_period: "2025-06" });
    if (url.pathname === "/api/forecast/results" || url.pathname === "/api/forecast/group-summary") return response([]);
  });
  mount("forecast");
  fireEvent.change(await screen.findByLabelText("Kỳ đánh giá"), { target: { value: "2025-05" } });
  fireEvent.click(screen.getByRole("button", { name: "Xem đánh giá" }));
  const summary = await screen.findByRole("table", { name: "Độ chính xác dự đoán" });
  expect(within(summary).getByText("90%")).toBeVisible();
  const details = screen.getByRole("table", { name: "Đánh giá theo nhóm bệnh" });
  expect(within(details).getByText("Nhóm kiểm thử A")).toBeVisible();
  expect(requests.mock.calls.some(([url]) => String(url) === "/api/forecast/accuracy?forecast_period=2025-05")).toBe(true);
});

it("Age period-detail actions preserve the selected group without another request", async () => {
  const requests = backend(); mount("age-analysis");
  await openChartData("Nhóm bệnh theo độ tuổi");
  const count = requests.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Theo kỳ" }));
  expect(screen.getByRole("region", { name: "Chi tiết nhóm bệnh theo kỳ" })).toHaveTextContent("Nhóm kiểm thử A");
  const toggle = screen.getByRole("button", { name: "Thu gọn số liệu · Nhóm bệnh theo độ tuổi" });
  fireEvent.click(toggle); fireEvent.click(toggle);
  expect(screen.getByRole("figure", { name: "Phân bố độ tuổi theo kỳ" })).toBeVisible();
  expect(requests.mock.calls.length).toBe(count);
});

it("Weather ranking stays visible while its 45-factor chart detail is collapsed and paginated", async () => {
  const requests = backend((url) => url.pathname === "/api/weather-ai/count/preview" ? response(countResult()) : undefined);
  mount("weather-risk"); await screen.findByRole("form", { name: "AI thời tiết" });
  fireEvent.change(screen.getByLabelText("Vĩ độ"), { target: { value: "10.8" } });
  fireEvent.change(screen.getByLabelText("Kinh độ"), { target: { value: "106.6" } });
  fireEvent.submit(screen.getByRole("form", { name: "AI thời tiết" }));
  expect(await screen.findByRole("table", { name: "Xếp hạng nhóm bệnh" })).toBeVisible();
  expect(screen.queryByRole("table", { name: "Toàn bộ 45 yếu tố" })).toBeNull();
  const count = requests.mock.calls.length;
  await openChartData("Yếu tố ảnh hưởng");
  const table = screen.getByRole("table", { name: "Toàn bộ 45 yếu tố" });
  expect(within(table).getAllByRole("row")).toHaveLength(21);
  fireEvent.change(screen.getByLabelText("Toàn bộ 45 yếu tố · Số dòng mỗi trang"), { target: { value: "50" } });
  expect(within(table).getAllByRole("row")).toHaveLength(46);
  expect(requests.mock.calls.length).toBe(count);
});

it("report rows without a corresponding chart remain standalone", async () => {
  backend((url) => url.pathname === "/api/dashboard/top-disease-groups" ? response([{ disease_group: "Group A", note: "No numeric series" }]) : undefined);
  mount("reports");
  fireEvent.change(await screen.findByLabelText("Loại báo cáo"), { target: { value: "leading" } });
  expect(await screen.findByRole("table", { name: "Bảng báo cáo" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Xem số liệu · Bảng báo cáo" })).toBeNull();
});

it("the English disclosure keeps its accessible relationships and chart choice", async () => {
  const requests = backend(); mount("dashboard", "en");
  const toggle = await screen.findByRole("button", { name: "View data · Hospital encounters by year" });
  const choice = screen.getByLabelText("Chart type · Hospital encounters by year");
  fireEvent.change(choice, { target: { value: "line" } });
  await waitFor(() => expect(screen.queryAllByText("Loading records…")).toHaveLength(0));
  const count = requests.mock.calls.length;
  fireEvent.click(toggle);
  expect(toggle).toHaveAccessibleName("Hide data · Hospital encounters by year");
  expect(screen.getByRole("table", { name: "Years" })).toBeVisible();
  fireEvent.click(toggle);
  expect(choice).toHaveValue("line");
  expect(requests.mock.calls.length).toBe(count);
});
