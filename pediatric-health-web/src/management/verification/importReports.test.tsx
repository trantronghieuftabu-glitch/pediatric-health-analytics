import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CSSProperties } from "react";
import { backend, mount, prepareDom, response } from "./backendScenario";
import { openChartData } from "./chartDetailsScenario";
import { importDate, importStatus, importTable, importValue } from "../importing/importPresentation";
import { loadReport } from "../reporting/reportData";
import { reportSummary } from "../reporting/reportPresentation";
import { chartSvg, svgPng } from "../reporting/chartExport";

// File verification runs in Vitest's Node host, not in the browser application.
declare const process: { env: Record<string, string | undefined> };
const { readFileSync, writeFileSync } = await vi.importActual<{
  readFileSync: (path: string) => Uint8Array;
  writeFileSync: (path: string, data: string | Uint8Array) => void;
}>("node:fs");

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const blobText = (blob: Blob) => new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsText(blob); });
function fontResponse(path: string) {
  const name = path.split("/").at(-1)!;
  const bytes = new Uint8Array(readFileSync(`public/assets/fonts/be-vietnam-pro/${name}`));
  return { ok: true, blob: async () => new Blob([bytes], { type: "font/ttf" }) } as Response;
}
function imageFixture() {
  return render(<div data-testid="chart-root" style={{ "--mc-surface": "#f3f8fc", "--mc-ink": "#233a4b", "--mc-muted": "#5c7181", "--mc-green": "#296ca5" } as CSSProperties}>
    <button>Do not export this control</button>
    <svg className="recharts-surface" width="360" height="180"><text x="20" y="40" fill="var(--mc-green)">Lượt bệnh viện</text><rect x="20" y="60" width="120" height="40" fill="var(--mc-green)" /></svg>
  </div>);
}

it("image export reports a real font failure instead of downloading a broken SVG", async () => {
  imageFixture(); vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
  await expect(chartSvg(screen.getByTestId("chart-root"), { title: "Báo cáo", caption: "2025-04" })).rejects.toThrow(/phông chữ/);
});

it("standalone SVG contains local Vietnamese fonts, theme colors, full labels and valid XML, without controls", async () => {
  imageFixture(); const requests = vi.fn(async (url: string) => fontResponse(url)); vi.stubGlobal("fetch", requests);
  const long = "Các bệnh viêm phổi & bệnh hô hấp — tên đầy đủ không bị cắt";
  const svg = await chartSvg(screen.getByTestId("chart-root"), { title: "Sức Khỏe Trẻ Em", caption: "2021-01 – 2025-04 · 8 tháng thiếu dữ liệu", annotations: [long] });
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(parsed.querySelector("parsererror")).toBeNull();
  expect(parsed.documentElement.getAttribute("width")).toBe("408");
  expect(Number(parsed.documentElement.getAttribute("height"))).toBeGreaterThan(250);
  expect([...parsed.querySelectorAll("text")].map((node) => node.textContent).join(" ")).toContain(long);
  expect(svg).toContain("@font-face"); expect(svg).toContain("base64,");
  expect(svg).toContain("#296ca5"); expect(svg).toContain("#f3f8fc");
  expect(svg).not.toContain("var("); expect(svg).not.toContain("Do not export this control");
  expect(parsed.querySelector("script,foreignObject,button")).toBeNull();
  expect(requests.mock.calls.every(([url]) => url.startsWith("/assets/fonts/be-vietnam-pro/"))).toBe(true);
  if (process.env.GRADUATION_EXPORT_EVIDENCE) writeFileSync(`${process.env.GRADUATION_EXPORT_EVIDENCE}/verified-chart.svg`, svg);
});

it("PNG conversion checks the actual file signature and dimensions and revokes its temporary URL", async () => {
  const pngBytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAI0lEQVR4nGP8//8/AymAiSTVDKMaiANMRKqDg1ENxACSQwkAVW0DHeN02ZEAAAAASUVORK5CYII="), (letter) => letter.charCodeAt(0));
  const OriginalURL = URL, revoke = vi.fn();
  vi.stubGlobal("URL", class extends OriginalURL { static createObjectURL() { return "blob:test-image"; } static revokeObjectURL = revoke; });
  vi.stubGlobal("Image", class { naturalWidth = 8; naturalHeight = 8; onload: () => void; set src(_value: string) { queueMicrotask(() => this.onload()); } });
  const draw = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: draw } as any);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => callback(new Blob([pngBytes], { type: "image/png" })));
  const png = await svgPng('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>');
  expect(png.type).toBe("image/png"); expect(png.size).toBe(pngBytes.length); expect(draw).toHaveBeenCalledOnce(); expect(revoke).toHaveBeenCalledWith("blob:test-image");
  if (process.env.GRADUATION_EXPORT_EVIDENCE) writeFileSync(`${process.env.GRADUATION_EXPORT_EVIDENCE}/png-code-path-fixture.png`, pngBytes);
  vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((callback) => callback(new Blob(["invalid file"], { type: "image/png" })));
  await expect(svgPng("<svg/>")).rejects.toThrow(/PNG không hợp lệ/);
});

it("import labels, values and UTC timestamps are readable and do not expose unsupported columns", () => {
  const metrics = importStatus("predict-current", { patient_rows: 257771, monthly_rows: 999, periods: 52, latest_import_at: "2026-10-10T07:30:00" }, "vi");
  expect(metrics).toContainEqual({ key: "patient_rows", label: "Tổng bản ghi đã nhập", value: "257.771" });
  expect(metrics.find((metric) => metric.key === "periods")?.value).toBe("52");
  expect(metrics.find((metric) => metric.key === "latest_import_at")?.value).toContain("14:30");
  expect(importDate("invalid", "vi")).toBe("—");
  expect(importValue(true, "vi")).toBe("Có");
  expect(importTable("parent-guide", [{ TENNHOMICD: "Nhóm A", patient_name: "Private patient", patient_id: "Private ID" }], true).rows).toEqual([{ TENNHOMICD: "Nhóm A" }]);
});

it("import page shows a concise Vietnamese summary, the complete filename on demand and no raw status fields", async () => {
  backend((url) => url.pathname === "/api/import/patient-data/status" ? response({ has_patient_data: true, patient_rows: 257771, monthly_rows: 23232, periods: 52, uploaded_file: "very-long-hospital-workbook-name.xlsx", latest_import_at: "2026-10-10T07:30:00Z" }) : undefined);
  mount("data-import");
  expect(await screen.findByText("257.771")).toBeVisible();
  expect(screen.getByText("52")).toBeVisible();
  expect(screen.getByText("Tổng bản ghi đã nhập")).toBeVisible();
  expect(screen.getByTitle("very-long-hospital-workbook-name.xlsx")).toBeVisible();
  expect(screen.queryByText("monthly_rows")).toBeNull(); expect(screen.queryByText("has_patient_data")).toBeNull(); expect(screen.queryByText("true")).toBeNull();
  expect(screen.getByRole("button", { name: "Xem trước" })).toBeDisabled();
});

it("invalid file types are rejected in the UI without submitting a workbook", async () => {
  const requests = backend(); mount("data-import"); await screen.findByLabelText("Chọn tệp Excel (.xlsx)");
  fireEvent.change(screen.getByLabelText("Chọn tệp Excel (.xlsx)"), { target: { files: [new File(["test"], "wrong.xls")] } });
  expect(screen.getByRole("alert")).toHaveTextContent("Chỉ hỗ trợ tệp Excel .xlsx");
  expect(screen.getByRole("button", { name: "Nhập dữ liệu" })).toBeDisabled();
  expect(requests.mock.calls.filter(([, request]) => request.method === "POST")).toHaveLength(0);
});

it("dragged workbooks must be previewed again after replacement and can be removed", async () => {
  const requests = backend(url => url.pathname === "/api/import/predict-current/preview"
    ? response({ valid_rows: 1, missing_columns: [], preview_token: "qa-preview-token" })
    : undefined);
  mount("data-import");
  const picker = await screen.findByRole("button", { name: "Chọn tệp" });
  const dropzone = picker.closest(".mc-import-dropzone")!;
  const preview = screen.getByRole("button", { name: "Xem trước" });
  const submit = screen.getByRole("button", { name: "Nhập dữ liệu" });
  expect(screen.getAllByRole("button", { name: "Đặt lại" })).toHaveLength(1);

  const first = new File([new Uint8Array(1500)], "dropped.xlsx");
  fireEvent.dragEnter(dropzone, { dataTransfer: { types: ["Files"] } });
  expect(dropzone).toHaveAttribute("data-dragging", "true");
  fireEvent.drop(dropzone, { dataTransfer: { types: ["Files"], files: [first] } });
  expect(dropzone).toHaveAttribute("data-dragging", "false");
  expect(screen.getByText("dropped.xlsx")).toBeVisible();
  expect(screen.getByText(/1,5\s*kB/i)).toBeVisible();
  expect(submit).toBeDisabled();
  await waitFor(() => expect(preview).toBeEnabled());
  fireEvent.click(preview);
  await waitFor(() => expect(submit).toBeEnabled());
  const [{ body }] = requests.mock.calls.filter(([, req]) => req.method === "POST").map(([, req]) => req);
  expect((body as FormData).get("file")).toBe(first);

  const second = new File(["new"], "replacement.xlsx");
  fireEvent.drop(dropzone, { dataTransfer: { types: ["Files"], files: [second] } });
  expect(screen.getByText("replacement.xlsx")).toBeVisible();
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Bỏ chọn" }));
  expect(screen.queryByText("replacement.xlsx")).toBeNull();
  expect(preview).toBeDisabled();
  expect(picker).toHaveFocus();
  fireEvent.drop(dropzone, { dataTransfer: { types: ["Files"], files: [first, second] } });
  expect(screen.getByRole("alert")).toHaveTextContent("Mỗi lần chỉ chọn một tệp Excel.");
  expect(preview).toBeDisabled();
});

it("safe preview fields remain bound to the selected file, and confirmed uploads cannot be duplicated", async () => {
  let finish!: (response: Response) => void;
  const requests = backend((url, request) => {
    if (url.pathname.endsWith("/parent-guide/preview")) return response({ sheet: "HuongDan-PhuHuynh", total_rows: 1, valid_rows: 1, invalid_rows: 0, missing_columns: [], preview_token: "qa-preview-token", sample_rows: [{ TENNHOMICD: "Nhóm mẫu", patient_name: "Private patient", patient_id: "Private ID" }] });
    if (url.pathname.endsWith("/parent-guide") && request.method === "POST") return new Promise<Response>((resolve) => { finish = resolve; });
  });
  mount("data-import"); fireEvent.click(await screen.findByRole("button", { name: "Hướng dẫn phụ huynh" }));
  const file = await screen.findByLabelText("Chọn tệp Excel (.xlsx)");
  fireEvent.change(file, { target: { files: [new File(["xlsx"], "guide.xlsx")] } });
  fireEvent.click(screen.getByRole("button", { name: "Xem trước" }));
  expect(await screen.findByText("Nhóm mẫu")).toBeVisible(); expect(screen.queryByText("Private patient")).toBeNull();
  expect(screen.queryByText("valid_rows")).toBeNull(); expect(screen.getByText("Dòng hợp lệ")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Nhập dữ liệu" }));
  const dialog = screen.getByRole("dialog", { name: "Xác nhận thay thế dữ liệu?" });
  expect(requests.mock.calls.filter(([url, request]) => String(url) === "/api/import/parent-guide" && request.method === "POST")).toHaveLength(0);
  const submit = within(dialog).getByRole("button", { name: "Xác nhận" }); fireEvent.click(submit); fireEvent.click(submit);
  await waitFor(() => expect(submit).toBeDisabled());
  expect(file).toBeDisabled(); expect(screen.getByRole("button", { name: "Dữ liệu bệnh viện" })).toBeDisabled();
  finish(response({ message: "Private patient must not be displayed" }));
  expect(await screen.findByText("Đã nhập dữ liệu thành công.")).toBeVisible();
  expect(screen.queryByText(/Private patient/)).toBeNull();
  expect(requests.mock.calls.filter(([url, request]) => String(url) === "/api/import/parent-guide" && request.method === "POST")).toHaveLength(1);
  const submitted = requests.mock.calls.find(([url, request]) => String(url) === "/api/import/parent-guide" && request.method === "POST")![1].body as FormData;
  expect(submitted.get("preview_token")).toBe("qa-preview-token");
  expect(submitted.get("confirm_replacement")).toBe("true");
});

it("failed import retains confirmation and shows no false success or raw patient payload", async () => {
  backend((url, request) => url.pathname === "/api/import/predict-current/preview"
    ? response({ valid_rows: 1, missing_columns: [], preview_token: "qa-preview-token" })
    : url.pathname === "/api/import/predict-current" && request.method === "POST" ? response({ detail: "invalid row: Private patient" }, 422) : undefined);
  mount("data-import"); const file = await screen.findByLabelText("Chọn tệp Excel (.xlsx)");
  fireEvent.change(file, { target: { files: [new File(["xlsx"], "hospital.xlsx")] } });
  fireEvent.click(screen.getByRole("button", { name: "Xem trước" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Nhập dữ liệu" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Nhập dữ liệu" }));
  const dialog = screen.getByRole("dialog"); fireEvent.click(within(dialog).getByRole("button", { name: "Xác nhận" }));
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Tệp hoặc cấu trúc dữ liệu chưa hợp lệ");
  expect(screen.queryByText(/Private patient/)).toBeNull(); expect(screen.queryByText("Đã nhập dữ liệu thành công.")).toBeNull();
});

it("English import localizes preview warnings and retains the safety instructions in conflicts", async () => {
  backend((url, request) => {
    if (url.pathname.endsWith("/predict-current/preview")) return response({
      valid_rows: 1, missing_columns: [], preview_token: "qa-preview-token",
      warnings: [
        "Các dòng không hợp lệ sẽ không được lưu.",
        "Dữ liệu thiếu các kỳ liền trước kỳ dự báo: 2025-03, 2025-04",
      ],
    });
    if (url.pathname.endsWith("/predict-current") && request.method === "POST")
      return response({ detail: "Workbook hoặc dữ liệu hiện hành đã thay đổi. Vui lòng xem trước lại." }, 409);
  });
  mount("data-import", "en");
  const input = await screen.findByLabelText("Choose Excel workbook (.xlsx)");
  fireEvent.change(input, { target: { files: [new File(["xlsx"], "hospital.xlsx")] } });
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  expect(await screen.findByText("Invalid rows will not be saved.")).toBeVisible();
  expect(screen.getByText("Data is missing for periods immediately before the forecast: 2025-03, 2025-04")).toBeVisible();
  fireEvent.click(within(screen.getByRole("region", { name: "Hospital records" })).getByRole("button", { name: "Import data" }));
  const dialog = screen.getByRole("dialog", { name: "Replace the current dataset?" });
  expect(dialog).toHaveTextContent(/review the rows to be removed before confirming\./i);
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("The workbook or the current data has changed. Preview the workbook again.");
});

it.each([
  ["Dữ liệu bệnh viện", "predict-current", { result: { changed: false } }],
  ["Danh mục mã bệnh", "disease-codes", { changed: false }],
])("shows no change after submitting an existing %s workbook", async (label, path, result) => {
  backend((url, request) => url.pathname === `/api/import/${path}/preview`
    ? response({ valid_rows: 1, missing_columns: [], preview_token: "qa-preview-token", current_rows: 2, removed_rows: 1 })
    : url.pathname === `/api/import/${path}` && request.method === "POST" ? response(result) : undefined);
  mount("data-import");
  fireEvent.click(await screen.findByRole("button", { name: label }));
  const file = await screen.findByLabelText("Chọn tệp Excel (.xlsx)");
  fireEvent.change(file, { target: { files: [new File(["xlsx"], "duplicate.xlsx")] } });
  const submit = screen.getByRole("button", { name: "Nhập dữ liệu" });
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Xem trước" }));
  await waitFor(() => expect(submit).toBeEnabled());
  expect(screen.getByText("Dòng loại khỏi bộ hiện hành")).toBeVisible();
  fireEvent.click(submit);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Xác nhận" }));
  expect(await screen.findByText("Dữ liệu nhập trùng với dữ liệu hiện tại.")).toBeVisible();
  expect(screen.queryByText("Đã nhập dữ liệu thành công.")).toBeNull();
});

const matrix = { rows: [{ year: 2025, months: Array.from({ length: 12 }, (_, index) => ({ month: index + 1, case_count: index === 0 ? 12 : 0 })) }] };
function calendarBackend() {
  return backend((url) => url.pathname === "/api/reports/by-month-year" ? response(matrix) : url.pathname === "/api/dashboard/monthly-statistics" ? response([{ period: "2025-01", disease_group: "A", case_count: 7 }, { period: "2025-01", disease_group: "B", case_count: 5 }, { period: "2025-02", disease_group: "A", case_count: 0 }]) : undefined);
}
it("padded report zeros become gaps only when there is no observed record; true zero survives", async () => {
  calendarBackend(); const rows = await loadReport("calendar", "", "", new AbortController().signal);
  expect(rows).toHaveLength(12); expect(rows[0].case_count).toBe(12); expect(rows[1].case_count).toBe(0); expect(rows[2].case_count).toBeNull();
  expect(reportSummary(rows)).toMatchObject({ total: 12, observed: 2, missing: 10, range: "2025-01 – 2025-02" });
  const annual = await loadReport("annual", "", "", new AbortController().signal);
  expect(annual).toEqual([{ year: 2025, case_count: 12, observed_months: 2, missing_months: 10 }]);
});

it("a filter containing only missing months cannot become a zero annual total", async () => {
  calendarBackend(); const rows = await loadReport("annual", "2025-05", "2025-12", new AbortController().signal);
  expect(rows[0].case_count).toBeNull(); expect(reportSummary(rows).total).toBeUndefined();
});

it("report UI uses observed coverage, preserves missing rows in detail and never advertises HTML as PDF", async () => {
  const requests = calendarBackend(); mount("reports");
  const summary = await screen.findByLabelText("Tổng quan báo cáo", undefined, { timeout: 3000 });
  expect(summary).toHaveTextContent("Kỳ có dữ liệu2");
  expect(within(screen.getByRole("region", { name: "Xem trước báo cáo" })).getByText(/2025-01 – 2025-02/)).toBeVisible();
  expect(await screen.findByText(/10 tháng chưa có dữ liệu quan sát/)).toBeVisible();
  await openChartData("Bảng báo cáo");
  expect(screen.getByRole("table", { name: "Bảng báo cáo" })).toHaveTextContent("2025-12");
  expect(screen.getByRole("table", { name: "Bảng báo cáo" })).toHaveTextContent("—");
  fireEvent.change(screen.getByLabelText("Định dạng báo cáo"), { target: { value: "html" } });
  expect(screen.getByRole("button", { name: "Xuất bản in HTML" })).toBeVisible(); expect(screen.queryByRole("button", { name: /PDF/ })).toBeNull();
  fireEvent.change(screen.getByLabelText("Định dạng báo cáo"), { target: { value: "pdf" } });
  expect(screen.getByRole("button", { name: "Xuất báo cáo PDF" })).toBeVisible();
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it("report CSV is a real UTF-8 file containing every filtered row and empty cells for unobserved months", async () => {
  calendarBackend();
  const OriginalURL = URL, revoke = vi.fn(); let exported: Blob | undefined, filename = "";
  vi.stubGlobal("URL", class extends OriginalURL { static createObjectURL(blob: Blob) { exported = blob; return "blob:report-csv"; } static revokeObjectURL = revoke; });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { filename = this.download; });
  mount("reports"); await openChartData("Bảng báo cáo");
  fireEvent.click(screen.getByRole("button", { name: "Xuất CSV" }));
  const csv = await blobText(exported!);
  expect(exported!.type).toBe("text/csv;charset=utf-8"); expect(filename).toBe("graduation-report-calendar.csv");
  expect(csv.split("\r\n")).toHaveLength(13); expect(csv).toContain('"Năm","Tháng","Kỳ dữ liệu","Số lượt"');
  expect(csv).toContain('"2025","2","2025-02","0"');
  expect(csv).toContain('"2025","3","2025-03",""');
  if (process.env.GRADUATION_EXPORT_EVIDENCE) writeFileSync(`${process.env.GRADUATION_EXPORT_EVIDENCE}/verified-report.csv`, csv);
  await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:report-csv"));
});

it("SVG download uses the current report and reports a refused download without claiming success", async () => {
  backend((url) => url.pathname.startsWith("/assets/fonts/") ? fontResponse(url.pathname) : undefined);
  const OriginalURL = URL, revoke = vi.fn(); let exported: Blob | undefined;
  vi.stubGlobal("URL", class extends OriginalURL { static createObjectURL(blob: Blob) { exported = blob; return "blob:chart"; } static revokeObjectURL = revoke; });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => { throw new Error("Download refused"); });
  mount("reports"); await screen.findByLabelText("Định dạng ảnh biểu đồ");
  fireEvent.change(screen.getByLabelText("Định dạng ảnh biểu đồ"), { target: { value: "svg" } });
  fireEvent.click(screen.getByRole("button", { name: "Tải biểu đồ" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Trình duyệt không cho phép tải tệp");
  expect(exported?.type).toBe("image/svg+xml;charset=utf-8");
  const generated = await blobText(exported!);
  expect(generated).toContain("Tháng / năm"); expect(click).toHaveBeenCalledOnce();
  expect(generated).not.toContain("var(");
  if (process.env.GRADUATION_EXPORT_EVIDENCE) writeFileSync(`${process.env.GRADUATION_EXPORT_EVIDENCE}/report-chart-from-render.svg`, generated);
  await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:chart"));
});

it("an active import job disables new uploads and explains why", async () => {
  backend((url) => url.pathname === "/api/import/job-status" ? response({ active: true, job: { id: "qa" } }) : undefined);
  mount("data-import"); const file = await screen.findByLabelText("Chọn tệp Excel (.xlsx)");
  fireEvent.change(file, { target: { files: [new File(["xlsx"], "hospital.xlsx")] } });
  expect(await screen.findByText("Đang có tác vụ nhập dữ liệu. Vui lòng chờ hoàn tất.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Nhập dữ liệu" })).toBeDisabled();
});

it("changing report filters while an image is preparing cancels the obsolete download", async () => {
  backend((url) => url.pathname.startsWith("/assets/fonts/") ? fontResponse(url.pathname) : undefined);
  let ready!: () => void;
  const previous = Object.getOwnPropertyDescriptor(document, "fonts");
  Object.defineProperty(document, "fonts", { configurable: true, value: { ready: new Promise<void>((resolve) => { ready = resolve; }) } });
  const OriginalURL = URL, create = vi.fn();
  vi.stubGlobal("URL", class extends OriginalURL { static createObjectURL = create; static revokeObjectURL() {} });
  try {
    mount("reports"); await screen.findByLabelText("Định dạng ảnh biểu đồ");
    fireEvent.change(screen.getByLabelText("Định dạng ảnh biểu đồ"), { target: { value: "svg" } });
    fireEvent.click(screen.getByRole("button", { name: "Tải biểu đồ" }));
    expect(screen.getByRole("button", { name: "Đang xuất ảnh…" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Từ tháng"), { target: { value: "2025-04" } });
    await screen.findByRole("button", { name: "Tải biểu đồ" });
    ready();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(create).not.toHaveBeenCalled();
  } finally { if (previous) Object.defineProperty(document, "fonts", previous); else delete (document as any).fonts; }
});
