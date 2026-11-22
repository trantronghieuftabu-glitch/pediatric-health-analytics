import { pickManualPeriod } from "./backendScenario";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { backend, mount, operator, prepareDom, response, selectIcdCodes } from "./backendScenario";
import { icdDiseases, icdResult, icdOverview } from "./diseaseScenario";
import { diseaseChart, type DiseaseView } from "../analytics/diseases/diseaseApi";
import { gateway } from "../network/client";

beforeAll(async () => { await import("../analytics/diseases/DiseaseStudy"); });
beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); gateway.identify(null); });
const views: DiseaseView[] = ["seasonal", "age", "monthly", "gender", "trend", "areas"];
function scenario(extra?: Parameters<typeof backend>[0]) {
  return backend((url, init) => extra?.(url, init) || (views.some(v => url.pathname === `/api/analytics/diseases/${v}`)
    ? response(url.searchParams.has("codes") ? icdResult(url.pathname.split("/").at(-1) as DiseaseView, url.searchParams.getAll("codes")) : icdOverview(url.pathname.split("/").at(-1) as DiseaseView)) : undefined));
}
async function choose(code: string) {
  const trigger = await screen.findByText("Chọn mã bệnh", { exact: false, selector: "summary span" });
  const details = trigger.closest("details")!;
  if (!details.open) fireEvent.click(trigger.closest("summary")!);
  fireEvent.click(await screen.findByRole("checkbox", { name: new RegExp(code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " ") }));
  fireEvent.click(screen.getByRole("button", { name: "Xong" }));
  await screen.findByTestId("icd-total");
}

it.each(views)("%s has real read contracts, chart/table/KPI parity and no group API", async view => {
  const requests = scenario(); mount(`icd-${view}`);
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("10");
  expect(requests.mock.calls.some(([url]) => String(url).includes(`/diseases/${view}?`))).toBe(true);
  await choose("G01*");
  expect(screen.getByTestId("icd-total")).toHaveTextContent("2");
  const plot = screen.getByRole("figure");
  await waitFor(() => expect(plot.querySelector(view === "monthly" ? "button[data-period]" : "svg")).not.toBeNull());
  const summary = screen.getByRole("table", { name: "Tổng hợp theo mã ICD" });
  expect(summary).toHaveTextContent("G01*");
  fireEvent.click(screen.getByRole("button", { name: /Xem số liệu/ }));
  const detail = screen.getByRole("table", { name: "Chi tiết số lượt bệnh cụ thể" });
  expect(within(detail).getAllByRole("row")).toHaveLength(3);
  const counts = within(detail).getAllByRole("row").slice(1).map(row => Number(within(row).getAllByRole("cell").at(-1)!.textContent));
  expect(counts.reduce((sum, value) => sum + value, 0)).toBe(2);
  expect(requests.mock.calls.every(([url, init]) => init.method === "GET" && !String(url).includes("/api/dashboard/") && !String(url).includes("/api/areas/"))).toBe(true);
});

it("series preserve full ICD identity, dotted codes and missing-versus-zero months", () => {
  const data = icdResult("trend", ["G01", "G01*", "B02.2"]);
  data.observed_periods = ["2025-01", "2025-03", "2025-04"];
  const rows = diseaseChart(data, "Unknown");
  expect(rows.find(r => r.label === "2025-02")).toEqual({ label: "2025-02", d0: null, d1: null, d2: null });
  expect(rows.find(r => r.label === "2025-04")).toEqual({ label: "2025-04", d0: 0, d1: 0, d2: 0 });
  expect(rows.reduce((n,r) => n+Number(r.d0 ?? 0)+Number(r.d1 ?? 0)+Number(r.d2 ?? 0),0)).toBe(6);
});

it("same-name ICDs stay separate, selection is capped at five, and special characters reach the API", async () => {
  const calls = scenario();mount("icd-trend");
  for (const d of icdDiseases.slice(0,5)) await choose(d.icd_code);
  fireEvent.click(screen.getByText("Chọn mã bệnh", { exact: false, selector: "summary span" }).closest("summary")!);
  expect(await screen.findByRole("checkbox", { name: /Q31.5/ })).toBeDisabled();
  expect(screen.getByRole("checkbox", { name: /^G01\* / })).not.toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Xong" }));
  const last = calls.mock.calls.filter(([url]) => String(url).includes("/diseases/trend?")).at(-1)!;
  expect(new URL(String(last[0]),"http://local").searchParams.getAll("codes")).toEqual(icdDiseases.slice(0,5).map(d=>d.icd_code));
  expect(screen.getByRole("table", { name: "Tổng hợp theo mã ICD" })).toHaveTextContent("Chưa xác định tên");
  expect(new URLSearchParams(location.search).getAll("icd")).toEqual([]);
  expect(String(last[0])).toContain("%E2%80%A0");
});

it("server-side search is debounced/paged and never clears selected codes", async () => {
  const calls = scenario(url => url.pathname === "/api/analytics/diseases" && url.searchParams.get("search") === "A91"
    ? response({ items: [icdDiseases[3]], total: 30 }) : undefined);
  mount("icd-trend");await choose("G01*");
  fireEvent.click(screen.getByText("Chọn mã bệnh", { exact: false, selector: "summary span" }).closest("summary")!);
  fireEvent.change(screen.getByLabelText("Tìm theo mã ICD hoặc tên bệnh"), { target: { value: "A91" } });
  await waitFor(() => expect(calls.mock.calls.some(([url]) => String(url).includes("search=A91"))).toBe(true));
  fireEvent.click(await screen.findByRole("checkbox", { name: /^A91 / }));
  fireEvent.click(within(screen.getByRole("navigation", { name: "Phân trang mã bệnh" })).getByRole("button", { name: "Trang sau" }));
  await waitFor(() => expect(calls.mock.calls.some(([url]) => String(url).includes("offset=25"))).toBe(true));
  expect(screen.getByRole("list", { name: "Mã bệnh đã chọn" })).toHaveTextContent("G01*");
});

it("age/period filters stay out of the URL, validate locally and preserve missing-age choices", async () => {
  const calls = scenario();mount("icd-age");await choose("G01");
  fireEvent.change(screen.getByLabelText("Từ tháng tuổi"), { target: { value: "0" } });
  fireEvent.change(screen.getByLabelText("Đến tháng tuổi"), { target: { value: "12" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Tính cả lượt chưa có tháng tuổi" }));
  await waitFor(() => expect(calls.mock.calls.some(([url]) => String(url).includes("max_month_age=12") && String(url).includes("include_unknown_age=false"))).toBe(true));
  expect(location.search).not.toContain("icd_max=");
  await pickManualPeriod("Từ kỳ", "2025-03");
  await pickManualPeriod("Đến kỳ", "2025-01");
  expect(screen.getByRole("alert")).toHaveTextContent("Kiểm tra khoảng thời gian");
  expect(screen.queryByTestId("icd-total")).toBeNull();
});

it("legacy URL filters are ignored with English wording and a directly granted Staff account", async () => {
  scenario(url => url.pathname === "/api/auth/me" ? response({ ...operator, role:"staff", permissions:["feature.disease_analytics"] }) : undefined);
  mount("icd-gender&icd_from=2025-01", "en");
  await selectIcdCodes(["G01*"]);
  await screen.findByRole("heading", { name:"Specific diseases by gender", level:1 });
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("2");
  expect(screen.getByLabelText("From period")).toHaveTextContent("All periods");
});

it.each([200, 503])("a stale response (%s) never replaces the latest filters", async status => {
  let finish!: (r: Response) => void;
  scenario(url => url.pathname === "/api/analytics/diseases/trend" && url.searchParams.get("codes") === "G01" && !url.searchParams.has("from_period")
    ? new Promise<Response>(resolve => { finish = resolve; }) : undefined);
  mount("icd-trend");await selectIcdCodes(["G01"], false);await waitFor(()=>expect(finish).toBeTypeOf("function"));
  await pickManualPeriod("Từ kỳ", "2025-03");
  await screen.findByTestId("icd-total");
  const old=icdResult();old.total_encounters=999;
  await act(async()=>finish(response(status === 200 ? old : { detail: "Old error" }, status)));
  expect(screen.getByTestId("icd-total")).toHaveTextContent("2");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("failed refresh removes old statistics, reports the failure and supports retry", async () => {
  let fail=false;
  scenario(url => url.pathname === "/api/analytics/diseases/trend" && fail ? response({ detail:"Đọc dữ liệu thất bại" },503) : undefined);
  mount("icd-trend");await choose("G01");fail=true;
  fireEvent.click(screen.getByRole("button", { name:"Làm mới số liệu" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Máy chủ chưa tải được thống kê. Vui lòng thử lại.");
  expect(screen.queryByTestId("icd-total")).toBeNull();
  expect(screen.queryByRole("figure")).toBeNull();
  expect(screen.getByRole("list",{name:"Mã bệnh đã chọn"})).toHaveTextContent("G01");
  fail=false;fireEvent.click(screen.getByRole("button",{name:"Thử lại"}));
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("2");
});

it("no data is honest and never fabricates a chart or drops the chosen ICD", async () => {
  scenario(url => {
    if (url.pathname !== "/api/analytics/diseases/monthly") return;
    const value = icdResult("monthly");value.total_encounters=0;value.rows=[];value.observed_periods=[];
    value.diseases=value.diseases.map(d=>({...d, encounters:0,period_count:0}));return response(value);
  });
  mount("icd-monthly");await selectIcdCodes(["G01"]);
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("0");
  expect(screen.getByText("Không có lượt ghi nhận trong bộ lọc đã chọn.")).toBeVisible();
  expect(screen.queryByRole("figure")).toBeNull();
  expect(screen.getByRole("list",{name:"Mã bệnh đã chọn"})).toHaveTextContent("G01");
});

it("undated encounters stay in the total/detail table without a fabricated time point", async () => {
  scenario(url => {
    if (url.pathname !== "/api/analytics/diseases/trend") return;
    const value=icdResult();value.rows[1].category=null;value.diseases[0].missing_period=1;return response(value);
  });
  mount("icd-trend");await selectIcdCodes(["G01"]);
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("2");
  expect(screen.getByText("Chưa rõ kỳ: 1 lượt")).toBeVisible();
  expect(screen.getByText("Chưa rõ kỳ: 1 lượt")).toHaveAttribute("title", "Tổng = 1 lượt có kỳ + 1 lượt chưa xác định kỳ.");
  const value=icdResult();value.rows[1].category=null;
  const plotted=diseaseChart(value,"Unknown");
  expect(plotted.some(r=>r.label==="Unknown")).toBe(false);
  expect(plotted.reduce((total,row)=>total+Number(row.d0||0),0)).toBe(1);
});
