import { pickManualPeriod } from "./backendScenario";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DiseasePicker } from "../analytics/diseases/DiseasePicker";
import { AnalyticsReadScope } from "../state/AnalyticsReadScope";
import { backend, mount, operator, prepareDom, response, selectIcdCodes } from "./backendScenario";
import { icdDiseases, icdResult } from "./diseaseScenario";
import ManagementApplication from "../application/ManagementApplication";

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const isCatalogue = (url: unknown) => new URL(String(url), "http://localhost").pathname === "/api/analytics/diseases";
function picker() {
  return render(<AnalyticsReadScope user={operator} screen="icd-seasonal"><DiseasePicker codes={["G01*"]} change={vi.fn()} /></AnalyticsReadScope>);
}
function openPicker() {
  const trigger = screen.getByRole("button", { name: /Chọn mã bệnh/ });
  fireEvent.click(trigger);
  return trigger;
}

it("closed picker does not reload catalogue; reload clears both ICD and other Analytics filters", async () => {
  const calls = backend(url => url.pathname === "/api/analytics/diseases/seasonal"
    ? response(icdResult("seasonal", url.searchParams.getAll("codes"))) : undefined);
  const view = mount("icd-seasonal");
  await selectIcdCodes(["G01*"]);
  await pickManualPeriod("Từ kỳ", "2025-01");
  await screen.findByTestId("icd-total"); calls.mockClear();
  await screen.findByTestId("icd-total");
  expect(screen.getByRole("list", { name: "Mã bệnh đã chọn" })).toHaveTextContent("G01*");
  expect(screen.getAllByText("Tên bệnh trùng").length).toBeGreaterThan(0);
  expect(calls.mock.calls.filter(([url]) => isCatalogue(url))).toHaveLength(0);
  view.unmount(); calls.mockClear(); render(<ManagementApplication />);
  await screen.findByTestId("icd-total");
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  expect(screen.queryByRole("list", { name: "Mã bệnh đã chọn" })).toBeNull();
  expect(screen.getByLabelText("Số bệnh hiển thị")).toHaveValue("5");
  expect(screen.getByLabelText("Số bệnh hiển thị")).toBeEnabled();
  expect(calls.mock.calls.filter(([url]) => isCatalogue(url))).toHaveLength(0);
  expect(calls.mock.calls.filter(([url]) => String(url).includes("/diseases/seasonal?"))).toHaveLength(1);
});

it("opening fetches once; closing stops reads, reopening performs a fresh request", async () => {
  const calls = backend(url => isCatalogue(url) ? response({ items: icdDiseases, total: 6 }) : undefined);
  picker(); expect(calls).not.toHaveBeenCalled(); openPicker();
  await screen.findByRole("checkbox", { name: /^G01\* / }); expect(calls).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Xong" })); await act(async () => {});
  expect(calls).toHaveBeenCalledTimes(1); openPicker();
  await screen.findByRole("checkbox", { name: /^G01\* / }); expect(calls).toHaveBeenCalledTimes(2);
});

it("search waits for debounce and does not fetch intermediate queries or refetch when closed", async () => {
  vi.useFakeTimers();
  const calls = backend(url => isCatalogue(url) ? response({ items: icdDiseases, total: 6 }) : undefined);
  picker(); await act(async () => openPicker());
  const input = screen.getByLabelText("Tìm theo mã ICD hoặc tên bệnh");
  fireEvent.change(input, { target: { value: "G" } }); fireEvent.change(input, { target: { value: "G01*" } });
  await act(async () => vi.advanceTimersByTimeAsync(249)); expect(calls).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTimeAsync(1)); expect(calls).toHaveBeenCalledTimes(2);
  expect(new URL(String(calls.mock.calls[1][0]), "http://localhost").searchParams.get("search")).toBe("G01*");
  fireEvent.change(input, { target: { value: "pending" } }); fireEvent.click(screen.getByRole("button", { name: "Xong" }));
  await act(async () => vi.advanceTimersByTimeAsync(1000)); expect(calls).toHaveBeenCalledTimes(2);
});

it("closing aborts an unfinished catalogue request and ignores its late response", async () => {
  let finish!: (r: Response) => void; let signal!: AbortSignal;
  backend((url, request) => isCatalogue(url) ? (signal = request.signal!, new Promise(resolve => { finish = resolve; })) : undefined);
  picker(); openPicker(); await waitFor(() => expect(finish).toBeTypeOf("function"));
  fireEvent.click(screen.getByRole("button", { name: "Xong" })); expect(signal.aborted).toBe(true);
  await act(async () => finish(response({ items: icdDiseases, total: 6 })));
  expect(screen.queryByRole("checkbox", { name: /^G01\* / })).toBeNull();
  expect(screen.getByRole("list", { name: "Mã bệnh đã chọn" })).toHaveTextContent("G01*");
});

it("catalogue error has retry and an honest empty result after recovery", async () => {
  let fail = true;
  const calls = backend(url => isCatalogue(url) ? response(fail ? { detail: "Catalogue unavailable" } : { items: [], total: 0 }, fail ? 503 : 200) : undefined);
  picker(); openPicker(); expect(await screen.findByRole("alert")).toHaveTextContent("Máy chủ chưa tải được thống kê. Vui lòng thử lại.");
  fail = false; fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
  expect(await screen.findByText("Không có mã phù hợp trong dữ liệu bệnh viện.")).toBeVisible(); expect(calls).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("list", { name: "Mã bệnh đã chọn" })).toHaveTextContent("G01*");
});

it("locates an accented ICD name beyond the first candidate page with an unaccented query", async () => {
  const pneumonia = { ...icdDiseases[0], icd_code: "J18.9", disease_name: "Viêm phổi - Pneumonia" };
  const read = backend(url => {
    if (!isCatalogue(url)) return;
    if (url.searchParams.get("search") === "ph") return response({
      items: url.searchParams.get("offset") === "100" ? [pneumonia] : [],
      total: 101,
    });
    return response({ items: [], total: 0 });
  });
  picker();
  openPicker();
  fireEvent.change(screen.getByLabelText("Tìm theo mã ICD hoặc tên bệnh"), { target: { value: "VIEM PHOI" } });
  expect(await screen.findByRole("checkbox", { name: /^J18\.9 Viêm phổi/ })).toBeVisible();
  expect(read.mock.calls.some(([url]) => String(url).includes("search=ph&offset=100"))).toBe(true);
});
