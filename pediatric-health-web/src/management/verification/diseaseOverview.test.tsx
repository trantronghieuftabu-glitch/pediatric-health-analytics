import { pickManualPeriod } from "./backendScenario";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { backend, mount, prepareDom, response, selectIcdCodes } from "./backendScenario";
import { icdOverview, icdResult } from "./diseaseScenario";
import { diseaseColors, prepareDiseaseChart } from "../analytics/diseases/diseaseChartModel";
import { diseaseReadError, type DiseaseView } from "../analytics/diseases/diseaseApi";
import { ApiFailure } from "../network/client";
import { ANALYTICS_TIMEOUT_MS, useRead } from "../state/resources";
import { ReadStatus } from "../interface/Elements";
import { AnalyticsReadScope } from "../state/AnalyticsReadScope";
import { gateway } from "../network/client";
import ManagementApplication from "../application/ManagementApplication";
import { screenStorageKey } from "../state/screenState";
import { emptySelection } from "../analytics/diseases/diseaseApi";

// Route transformation/import is separate from API/UI readiness. Do not spend
// Testing Library's KPI wait on a cold Vite lazy-chunk import during full runs.
beforeAll(async () => { await import("../analytics/diseases/DiseaseStudy"); });
beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const views: DiseaseView[] = ["seasonal","age","monthly","gender","trend","areas"];

it.each(views)("%s leaves dates empty in November 2026 and requests the whole observed range", async view => {
  vi.setSystemTime(new Date("2026-11-17T10:00:00+07:00"));
  const calls = backend(); mount("icd-" + view);
  await screen.findByTestId("icd-total");
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  expect(screen.getByLabelText("Đến kỳ")).toHaveTextContent("Tất cả kỳ");
  await waitFor(() => expect(screen.getByLabelText("Từ kỳ")).not.toHaveAttribute("aria-busy", "true"));
  fireEvent.click(screen.getByRole("button", { name: "Từ kỳ" }));
  expect(screen.getByRole("option", { name: "03/2025" })).toBeVisible();
  expect(screen.queryByRole("option", { name: "02/2025" })).toBeNull();
  fireEvent.keyDown(screen.getByRole("searchbox", { name: "Tìm kỳ · Từ kỳ" }), { key: "Escape" });
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  expect(screen.getByLabelText("Đến kỳ")).toHaveTextContent("Tất cả kỳ");
  const queries = calls.mock.calls.filter(([url]) => String(url).includes(`/diseases/${view}?`));
  expect(queries).toHaveLength(view === "monthly" ? 2 : 1);
  const q = new URL(String(queries[0][0]), "http://localhost").searchParams;
  for (const key of ["codes", "from_period", "to_period", "year"]) expect(q.has(key)).toBe(false);
});

it("navigation and a fresh app mount never introduce a current-month filter", async () => {
  vi.setSystemTime(new Date("2026-11-17T10:00:00+07:00"));
  const calls = backend(); const app = mount("icd-seasonal");
  await screen.findByTestId("icd-total");
  fireEvent.click(screen.getByRole("link", { name: "Bệnh cụ thể theo độ tuổi" }));
  await screen.findByTestId("icd-total");
  fireEvent.click(screen.getByRole("link", { name: "Bệnh cụ thể theo mùa" }));
  await screen.findByTestId("icd-total");
  app.unmount(); render(<ManagementApplication />);
  await screen.findByTestId("icd-total");
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  expect(screen.getByLabelText("Đến kỳ")).toHaveTextContent("Tất cả kỳ");
  const requests = calls.mock.calls.filter(([url]) => /\/diseases\/(seasonal|age)\?/.test(String(url)));
  expect(requests).toHaveLength(4);
  for (const [url] of requests) expect(String(url)).not.toMatch(/(?:from_period|to_period|year)=/);
});

it.each(["storage", "URL"])("ignores an out-of-source legacy %s filter and never restores it on a new app mount", async origin => {
  const { codes: _codes, ...filters } = { ...emptySelection, from: "2026-11", min: "12" };
  if (origin === "storage") localStorage.setItem(screenStorageKey(7, "icd-age"), JSON.stringify({ version: 1, values: { selection: filters } }));
  const calls = backend();
  const app = mount("icd-age" + (origin === "URL" ? "&icd_from=2026-11&icd_min=12" : ""));
  await screen.findByTestId("icd-total");
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  expect(screen.getByLabelText("Từ tháng tuổi")).toHaveValue(null);
  app.unmount(); render(<ManagementApplication />);
  await screen.findByTestId("icd-total");
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  expect(calls.mock.calls.some(([url])=>String(url).includes("2026-11"))).toBe(false);
});

it("an explicitly entered out-of-source time filter can be cleared without losing other current RAM filters", async () => {
  const calls=backend();mount("icd-age");await screen.findByTestId("icd-total");
  fireEvent.change(screen.getByLabelText("Từ tháng tuổi"),{target:{value:"12"}});
  await pickManualPeriod("Từ kỳ", "2026-11");
  await screen.findByText("Bộ lọc thời gian nằm ngoài phạm vi dữ liệu nguồn.");
  await selectIcdCodes(["G01*"]);
  fireEvent.click(screen.getByRole("button", { name: "Xóa lọc thời gian" }));
  await screen.findByTestId("icd-total");
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  expect(screen.getByLabelText("Từ tháng tuổi")).toHaveValue(12);
  expect(screen.getByRole("list", { name: "Mã bệnh đã chọn" })).toHaveTextContent("G01*");
  const last = calls.mock.calls.filter(([url]) => String(url).includes("/diseases/age?")).at(-1)!;
  const q = new URL(String(last[0]), "http://localhost").searchParams;
  expect(q.has("from_period")).toBe(false);
  expect(q.get("min_month_age")).toBe("12");
  expect(q.getAll("codes")).toEqual(["G01*"]);
  expect(location.search).not.toContain("icd_from");
  expect(localStorage.getItem(screenStorageKey(7, "icd-age"))).toBeNull();
});

it.each(views)("%s automatically loads an overview with separated Top-5 and complete-scope totals", async view => {
  const calls = backend(); mount("icd-"+view);
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("10");
  expect(screen.getByTestId("icd-scope-total")).toHaveTextContent("12");
  expect(screen.getByLabelText("Số bệnh hiển thị")).toHaveValue("5");
  expect(screen.getByLabelText("Số bệnh hiển thị")).toBeEnabled();
  expect(screen.queryByText(/Chọn ít nhất một mã/)).toBeNull();
  expect(document.querySelector("[data-chart-kind]")).not.toBeNull();
  expect(screen.getByRole("table",{name:"Tổng hợp theo mã ICD"})).toHaveTextContent("G01*");
  const requests = calls.mock.calls.filter(([url]) => String(url).includes(`/diseases/${view}?`));
  expect(requests).toHaveLength(view === "monthly" ? 2 : 1);
  expect(new URL(String(requests[0][0]),"http://localhost").searchParams.has("codes")).toBe(false);
  expect(calls.mock.calls.filter(([url]) => new URL(String(url),"http://localhost").pathname==="/api/analytics/diseases")).toHaveLength(0);
});

it.each([1,2,3,4,5])("%s explicitly selected ICDs retain exact identities and selected mode", async count => {
  const codes=["G01","G01*","A17.0†","A91","B02.2"].slice(0,count);
  const calls=backend(); mount("icd-age"); await selectIcdCodes(codes);
  expect(await screen.findByTestId("icd-total")).toHaveTextContent(String(count*2));
  expect(screen.getByLabelText("Số bệnh hiển thị")).toBeDisabled();
  const request=calls.mock.calls.filter(([url])=>String(url).includes("/diseases/age?")).at(-1)!;
  expect(new URL(String(request[0]),"http://localhost").searchParams.getAll("codes")).toEqual(codes);
});

it("removing the last ICD returns to dynamic overview while retaining the time filter", async () => {
  const calls=backend(); mount("icd-monthly"); await selectIcdCodes(["G01*"]);
  await pickManualPeriod("Từ kỳ", "2025-01");
  await screen.findByTestId("icd-total");
  fireEvent.click(screen.getByRole("button",{name:"Bỏ chọn G01*"}));
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("10");
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("01/2025");
  const last=calls.mock.calls.filter(([url])=>String(url).includes("/diseases/monthly?")).at(-1)!;
  const query=new URL(String(last[0]),"http://localhost").searchParams;
  expect(query.has("codes")).toBe(false); expect(query.get("from_period")).toBe("2025-01");
});

it("a failed overview is explicit and retry displays a fresh response rather than old statistics", async () => {
  let fail=true;
  backend(url=>url.pathname==="/api/analytics/diseases/age" ? response(fail?{detail:"SQL request failed"}:icdOverview("age"),fail?503:200):undefined);
  mount("icd-age");
  expect(await screen.findByRole("alert")).toHaveTextContent("Máy chủ chưa tải được thống kê. Vui lòng thử lại.");
  expect(screen.queryByTestId("icd-total")).toBeNull();
  fail=false;fireEvent.click(screen.getByRole("button",{name:"Thử lại"}));
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("10");
});

it("changing filters clears the old overview until the matching response arrives, and refresh calls again", async () => {
  let finish!: (r:Response)=>void;let wait=false;
  const calls=backend(url=>url.pathname==="/api/analytics/diseases/age" ? wait?new Promise(resolve=>{finish=resolve;}):response(icdOverview("age")):undefined);
  mount("icd-age");await screen.findByTestId("icd-total");wait=true;
  fireEvent.change(screen.getByLabelText("Từ tháng tuổi"),{target:{value:"12"}});
  await waitFor(()=>expect(finish).toBeTypeOf("function"));
  expect(screen.queryByTestId("icd-total")).toBeNull();
  const pendingCalls=calls.mock.calls.length;
  expect(screen.getByRole("button",{name:"Làm mới số liệu"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Làm mới số liệu"}));
  await act(async()=>{});expect(calls.mock.calls).toHaveLength(pendingCalls);
  const next={...icdOverview("age"),total_encounters:0,rows:[],diseases:[],scope_summary:{total_encounters:0,disease_count:0,missing_icd_encounters:0}};
  await act(async()=>finish(response(next)));
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("0");
  const analysisCount=calls.mock.calls.filter(([url])=>String(url).includes("/diseases/age?")).length;
  const optionsCount=calls.mock.calls.filter(([url])=>String(url).includes("/diseases/options")).length;wait=false;
  fireEvent.click(screen.getByRole("button",{name:"Làm mới số liệu"}));
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("10");
  expect(calls.mock.calls.filter(([url])=>String(url).includes("/diseases/age?"))).toHaveLength(analysisCount+1);
  expect(calls.mock.calls.filter(([url])=>String(url).includes("/diseases/options"))).toHaveLength(optionsCount+1);
});

it("the SQL Top-5 collision case has five distinct colors, stable across views and selection order", () => {
  const codes=["J18.9","Q38.1","J18.0","J02","C91.0"],colors=diseaseColors(codes);
  expect(new Set(colors.values()).size).toBe(5);
  for(const view of views){
    const data=icdResult(view,codes.slice().reverse());
    for(const series of prepareDiseaseChart(data,"Unknown").series)expect(series.color).toBe(colors.get(series.code));
  }
});

function TimeoutProbe() {
  const data=useRead("disease-timeout",signal=>gateway.send<{count:number}>("/api/test-disease-read",{signal}),true,"/api/test-disease-read");
  return <ReadStatus data={{...data,error:diseaseReadError(data.error)}}>{data.value && <output>{data.value.count}</output>}</ReadStatus>;
}
it("timeout remains bounded, cancels the request and shows a Vietnamese retry without accepting a late result", async () => {
  vi.useFakeTimers();let finish!: (r:Response)=>void;let signal!:AbortSignal;let hang=true;
  backend((url,request)=>url.pathname==="/api/test-disease-read" ? hang?(signal=request.signal!,new Promise(resolve=>{finish=resolve;})):response({count:8}):undefined);
  render(<AnalyticsReadScope user={{id:7,role:"admin",permissions:[]}} screen="icd-age"><TimeoutProbe /></AnalyticsReadScope>);
  await act(async()=>{});await act(async()=>vi.advanceTimersByTimeAsync(ANALYTICS_TIMEOUT_MS));
  expect(signal.aborted).toBe(true);
  expect(screen.getByRole("alert")).toHaveTextContent("Tải thống kê quá lâu. Vui lòng thử lại.");
  expect(screen.getByRole("alert")).not.toHaveTextContent("Analytics request timed out");
  await act(async()=>finish(response({count:99})));expect(screen.queryByText("99")).toBeNull();
  hang=false;await act(async()=>fireEvent.click(screen.getByRole("button",{name:"Thử lại"})));
  expect(screen.getByText("8")).toBeVisible();
});

it("permission and invalid-input errors remain meaningful without raw technical codes", () => {
  expect(diseaseReadError(new ApiFailure(403,"Forbidden","SQL_CODE"))?.message).toBe("Tài khoản chưa có quyền xem phân tích này.");
  expect(diseaseReadError(new ApiFailure(422,"Invalid input"))?.message).toContain("Bộ lọc chưa hợp lệ");
});

it("encounters without ICDs remain in scope totals without an invented disease or chart", async () => {
  backend(url=>url.pathname==="/api/analytics/diseases/age" ? response({ ...icdOverview("age"), total_encounters:0,diseases:[],rows:[],scope_summary:{total_encounters:3,disease_count:0,missing_icd_encounters:3} }):undefined);
  mount("icd-age");
  expect(await screen.findByTestId("icd-scope-total")).toHaveTextContent("3");
  expect(screen.getByTestId("icd-total")).toHaveTextContent("0");
  expect(screen.getByText(/Chưa có mã ICD hợp lệ để hiển thị/)).toBeVisible();
  expect(screen.getByText("3 lượt thiếu mã ICD.")).toBeVisible();
  expect(document.querySelector("[data-chart-kind]")).toBeNull();
});
