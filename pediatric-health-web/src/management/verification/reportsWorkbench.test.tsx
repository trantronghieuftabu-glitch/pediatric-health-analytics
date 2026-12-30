import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { backend, mount, operator, prepareDom, response } from "./backendScenario";
import { openChartData } from "./chartDetailsScenario";

// Preload the lazy screen module once per worker so the first test measures UI
// readiness rather than Vite's cold ESM transform of Recharts.
beforeAll(async () => { await import("../reporting/ReportBuilder"); });
beforeEach(prepareDom);
afterEach(async () => {
  cleanup();
  // saveDownload revokes its object URL on the next task. Retain the URL mock
  // until that cleanup has run instead of leaking a timer into the next test.
  await new Promise(resolve => setTimeout(resolve, 0));
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const changeTemplate = (value: string) => fireEvent.change(screen.getByLabelText("Loại báo cáo"), { target: { value } });
const textOf = (blob: Blob) => new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });
function downloads() {
  let blob!: Blob;
  const OriginalURL = URL;
  vi.stubGlobal("URL", class extends OriginalURL { static createObjectURL(value: Blob) { blob = value; return "blob:workbench"; } static revokeObjectURL() {} });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  return () => textOf(blob);
}

it("groups configuration, preview and all report downloads without duplicate chart controls", async () => {
  backend(); mount("reports");
  const configuration = await screen.findByRole("region", { name: "Cấu hình báo cáo" });
  const preview = screen.getByRole("region", { name: "Xem trước báo cáo" });
  expect(within(configuration).getByLabelText("Loại báo cáo")).toBeVisible();
  expect(screen.queryByText("Lập báo cáo")).toBeNull();
  expect(screen.queryByText(/Chọn mẫu và phạm vi dữ liệu/)).toBeNull();
  expect(document.querySelector(".mc-report-introduction")).toBeNull();
  const toolbar = await within(preview).findByRole("group", { name: "Công cụ biểu đồ báo cáo" });
  expect(within(configuration).getByRole("button", { name: "Tải lại" })).toBeVisible();
  expect(within(toolbar).getByLabelText(/Kiểu biểu đồ/)).toBeVisible();
  expect(preview.querySelectorAll(".mc-report-plot-toolbar")).toHaveLength(1);
  const exports = within(preview).getByLabelText("Xuất báo cáo");
  expect(within(exports).getByRole("button", { name: "Xuất CSV" })).toBeVisible();
  expect(within(exports).getByLabelText("Định dạng ảnh biểu đồ")).toBeVisible();
  expect(within(exports).getByRole("button", { name: "Tải biểu đồ" })).toBeVisible();
  expect(screen.queryByText(/Bản xem gọn/)).toBeNull();
  expect(screen.queryByRole("button", { name: "CSV" })).toBeNull();
  expect(screen.queryByRole("table", { name: "Bảng báo cáo" })).toBeNull();
});

it("uses only observed historical months and prevents reversed ranges from retaining a preview", async () => {
  const requests = backend((url) => url.pathname === "/api/dashboard/periods" ? response([{ period: "2025-04" }, { period: "2025-02" }, { period: "2025-04" }]) : undefined);
  mount("reports");
  const from = await screen.findByRole("combobox", { name: "Từ tháng" });
  expect(within(from).getAllByRole("option").map((item) => (item as HTMLOptionElement).value)).toEqual(["", "2025-02", "2025-04"]);
  fireEvent.change(from, { target: { value: "2025-04" } });
  fireEvent.change(screen.getByLabelText("Đến tháng"), { target: { value: "2025-02" } });
  expect(screen.getByRole("alert")).toHaveTextContent("Khoảng tháng không hợp lệ");
  expect(screen.getByRole("button", { name: "Tải lại" })).toBeDisabled();
  expect(screen.queryByLabelText("Xuất báo cáo")).toBeNull();
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it("offers actual stored Forecast months, keeps date scopes independent and does not run Forecast", async () => {
  const requests = backend((url) => url.pathname === "/api/forecast/group-summary" ? response([
    { forecast_period: "2025-05", disease_group: "Forecast A", predicted_cases: 15 },
    { forecast_period: "2025-07", disease_group: "Forecast B", predicted_cases: 20 },
  ]) : undefined);
  mount("reports");
  fireEvent.change(await screen.findByRole("combobox", { name: "Từ tháng" }), { target: { value: "2025-04" } });
  await screen.findByLabelText("Tổng quan báo cáo");
  changeTemplate("forecast");
  await waitFor(() => expect(screen.getByLabelText("Tháng dự báo")).toHaveValue("2025-07"));
  expect(within(screen.getByRole("region", { name: "Xem trước báo cáo" })).getByRole("heading", { name: "Dự báo số ca" })).toBeVisible();
  fireEvent.change(screen.getByLabelText("Định dạng báo cáo"), { target: { value: "pdf" } });
  fireEvent.click(screen.getByRole("button", { name: "Xuất báo cáo PDF" }));
  expect(within(await screen.findByRole("dialog")).getByRole("heading", { name: "Dự báo số ca" })).toBeVisible();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Đóng" }));
  fireEvent.change(screen.getByLabelText("Định dạng báo cáo"), { target: { value: "csv" } });
  const forecast = screen.getByLabelText("Tháng dự báo");
  expect(within(forecast).getAllByRole("option").map((item) => (item as HTMLOptionElement).value)).toEqual(["2025-05", "2025-07"]);
  expect(screen.queryByLabelText("Từ tháng")).toBeNull(); expect(screen.queryByLabelText("Đến tháng")).toBeNull();
  fireEvent.change(forecast, { target: { value: "2025-05" } });
  await openChartData("Bảng báo cáo");
  const table = screen.getByRole("table", { name: "Bảng báo cáo" });
  expect(table).toHaveTextContent("Forecast A"); expect(table).not.toHaveTextContent("Forecast B");
  changeTemplate("calendar");
  expect(screen.queryByLabelText("Tháng dự báo")).toBeNull(); expect(screen.getByLabelText("Từ tháng")).toHaveValue("2025-04");
  expect(screen.queryByRole("table", { name: "Bảng báo cáo" })).toBeNull();
  expect(requests.mock.calls.filter(([url]) => String(url).startsWith("/api/forecast/group-summary"))).toHaveLength(1);
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it("distinguishes unavailable Forecast from empty results and can retry without stale exports", async () => {
  let failure = true;
  backend((url) => url.pathname === "/api/forecast/group-summary" ? failure ? response({ detail: "Unavailable" }, 503) : response([]) : undefined);
  mount("reports"); await screen.findByLabelText("Tổng quan báo cáo"); changeTemplate("forecast");
  const preview = screen.getByRole("region", { name: "Xem trước báo cáo" });
  expect(await within(preview).findByRole("alert")).toBeVisible();
  expect(screen.getByLabelText("Tháng dự báo")).toHaveTextContent("Chưa tải được tháng dự báo");
  expect(screen.queryByLabelText("Xuất báo cáo")).toBeNull();
  failure = false; fireEvent.click(within(preview).getByRole("button", { name: "Thử lại" }));
  expect(await within(preview).findByText("Chưa có dữ liệu phù hợp với cấu hình này.")).toBeVisible();
  expect(screen.getByLabelText("Tháng dự báo")).toHaveTextContent("Chưa có kết quả dự báo");
  expect(screen.getByLabelText("Tháng dự báo")).toBeDisabled();
});

it("disables unavailable report templates for an operator without their permissions", async () => {
  const requests = backend((url) => url.pathname === "/api/auth/me" ? response({ ...operator, role: "staff", permissions: ["feature.reports"] }) : undefined);
  mount("reports"); await screen.findByLabelText("Tổng quan báo cáo");
  const options = within(screen.getByLabelText("Loại báo cáo"));
  expect(options.getByRole("option", { name: "Dự báo số ca" })).toBeDisabled();
  expect(options.getByRole("option", { name: "Nhóm bệnh theo mùa" })).toBeDisabled();
  expect(requests.mock.calls.some(([url]) => String(url).startsWith("/api/forecast/"))).toBe(false);
});

it("central CSV exports every matching sorted table row rather than the current page", async () => {
  backend((url) => url.pathname === "/api/dashboard/top-disease-groups" ? response(Array.from({ length: 32 }, (_, index) => ({ disease_group: `Bệnh ${index}`, case_count: index }))) : undefined);
  const content = downloads(); mount("reports"); await screen.findByLabelText("Tổng quan báo cáo"); changeTemplate("leading");
  await openChartData("Bảng báo cáo");
  fireEvent.change(screen.getByLabelText("Tìm trong Bảng báo cáo"), { target: { value: "Bệnh 1" } });
  fireEvent.change(screen.getByLabelText("Bảng báo cáo · Số dòng mỗi trang"), { target: { value: "10" } });
  fireEvent.click(screen.getByRole("button", { name: "Số lượt" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Xuất CSV" })).toHaveAttribute("title", "Xuất 11 dòng dữ liệu"));
  fireEvent.click(screen.getByRole("button", { name: "Xuất CSV" }));
  const csv = await content();
  expect(csv.split("\r\n")).toHaveLength(12);
  expect(csv).toContain('"Bệnh 1","1"'); expect(csv).toContain('"Bệnh 19","19"'); expect(csv).not.toContain('"Bệnh 2","2"');
  expect(csv.indexOf('"Bệnh 1","1"')).toBeLessThan(csv.indexOf('"Bệnh 19","19"'));
});

it("HTML content options change the real artifact and prevent an empty export", async () => {
  backend(); const content = downloads(); mount("reports"); await screen.findByLabelText("Tổng quan báo cáo");
  fireEvent.change(screen.getByLabelText("Định dạng báo cáo"), { target: { value: "html" } });
  fireEvent.click(screen.getByLabelText("Bảng số liệu"));
  fireEvent.click(screen.getByRole("button", { name: "Xuất bản in HTML" }));
  const html = await content();
  expect(html).toContain("<dl>"); expect(html).not.toContain("<table>"); expect(html).toContain("Tổng lượt trong kết quả");
  fireEvent.click(screen.getByLabelText("Tóm tắt số liệu"));
  expect(screen.getByRole("button", { name: "Xuất bản in HTML" })).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Bảng số liệu"));
  fireEvent.click(screen.getByRole("button", { name: "Xuất bản in HTML" }));
  expect(await content()).toContain("<table>"); expect(await content()).not.toContain("<dl>");
});

it("Report chart settings and focus share one toolbar and never reload source data", async () => {
  const requests = backend((url) => url.pathname === "/api/dashboard/top-disease-groups" ? response(Array.from({ length: 25 }, (_, index) => ({ disease_group: `Nhóm ${index}`, case_count: index }))) : undefined);
  mount("reports"); await screen.findByLabelText("Tổng quan báo cáo"); changeTemplate("leading");
  const expand = await screen.findByRole("button", { name: "Phóng to · Biểu đồ báo cáo" });
  const count = requests.mock.calls.length;
  const toolbar = screen.getByRole("group", { name: "Công cụ biểu đồ báo cáo" });
  const options = within(toolbar).getByText("Tùy chọn"); fireEvent.click(options);
  fireEvent.change(within(toolbar).getByLabelText("Số mục hiển thị"), { target: { value: "8" } });
  fireEvent.keyDown(options, { key: "Escape" });
  expect(options.closest("details")).not.toHaveAttribute("open"); expect(options).toHaveFocus();
  fireEvent.click(expand);
  const dialog = screen.getByRole("dialog"); fireEvent.click(within(dialog).getByRole("button", { name: "Đóng biểu đồ" }));
  expect(screen.getByLabelText("Số mục hiển thị")).toHaveValue("8");
  expect(requests.mock.calls.length).toBe(count);
});

it("English uses the same report workflow and genuine export formats", async () => {
  backend(); mount("reports", "en");
  await screen.findByLabelText("Report overview");
  expect(screen.getByRole("region", { name: "Report configuration" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Reload" })).toBeVisible();
  expect(screen.queryByText("Build a report")).toBeNull();
  expect(screen.queryByText(/Choose a template and data scope/)).toBeNull();
  expect(screen.getByLabelText("From month")).toBeVisible();
  expect(screen.getByLabelText("Through month")).toBeVisible();
  expect(screen.getByRole("button", { name: "Export CSV" })).toBeVisible();
  fireEvent.change(screen.getByLabelText("Report type"), { target: { value: "forecast" } });
  await waitFor(() => expect(screen.getByLabelText("Forecast month")).toHaveValue("2025-05"));
  expect(within(screen.getByLabelText("Report type")).getByRole("option", { name: "Case forecast" })).toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "Report preview" })).getByRole("heading", { name: "Case forecast" })).toBeVisible();
  fireEvent.change(screen.getByLabelText("Report format"), { target: { value: "pdf" } });
  fireEvent.click(screen.getByRole("button", { name: "Export PDF report" }));
  expect(within(await screen.findByRole("dialog")).getByRole("heading", { name: "Case forecast" })).toBeVisible();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
  expect(screen.queryByLabelText("From month")).toBeNull();
});
