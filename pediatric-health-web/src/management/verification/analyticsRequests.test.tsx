import { pickManualPeriod } from "./backendScenario";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRead, ANALYTICS_TIMEOUT_MS } from "../state/resources";
import { AnalyticsReadScope } from "../state/AnalyticsReadScope";
import { ReadStatus } from "../interface/Elements";
import { gateway } from "../network/client";
import { backend, mount, operator, prepareDom, response, selectIcdCodes } from "./backendScenario";
import { icdResult } from "./diseaseScenario";
import type { DiseaseView } from "../analytics/diseases/diseaseApi";
import { IdentityScope, useOperator } from "../security/Identity";

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); gateway.identify(null); });
const user = { id: 7, role: "admin", permissions: [] as string[] };
function Probe({ filter = "A", endpoint = "/api/test-analytics" }: { filter?: string; endpoint?: string }) {
  const data = useRead(["probe", filter], signal => gateway.send<{ value: string }>(endpoint, { query: { filter }, signal }), true, endpoint);
  return <><ReadStatus data={data}>{data.value && <output>{data.value.value}</output>}</ReadStatus><button onClick={data.reload}>Refresh</button></>;
}
const tree = (filter = "A", account = user, endpoint = "/api/test-analytics", page = "icd-seasonal") =>
  <AnalyticsReadScope user={account} screen={page}><Probe filter={filter} endpoint={endpoint} /></AnalyticsReadScope>;

it("remount immediately requests the source again and never renders the previous response", async () => {
  let finish!: (r: Response) => void; let round = 0;
  const calls = backend(url => url.pathname === "/api/test-analytics" ? ++round === 1 ? response({ value: "before import" }) : new Promise(resolve => { finish = resolve; }) : undefined);
  const view = render(tree()); await screen.findByText("before import"); view.unmount(); render(tree());
  expect(screen.queryByText("before import")).toBeNull(); expect(screen.getByText("Đang tải dữ liệu…")).toBeVisible();
  await waitFor(() => expect(finish).toBeTypeOf("function"));
  await act(async () => finish(response({ value: "after import" })));
  expect(await screen.findByText("after import")).toBeVisible(); expect(calls).toHaveBeenCalledTimes(2);
});

it("filter and endpoint changes clear the previous result before the new request completes", async () => {
  let finish!: (r: Response) => void;
  backend(url => url.pathname === "/api/test-analytics" ? url.searchParams.get("filter") === "A" ? response({ value: "A only" }) : new Promise(resolve => { finish = resolve; }) : url.pathname === "/api/other-analytics" ? response({ value: "other endpoint" }) : undefined);
  const view = render(tree()); await screen.findByText("A only"); view.rerender(tree("B"));
  expect(screen.queryByText("A only")).toBeNull(); await waitFor(() => expect(finish).toBeTypeOf("function"));
  await act(async () => finish(response({ value: "B only" }))); await screen.findByText("B only");
  view.rerender(tree("B", user, "/api/other-analytics")); expect(screen.queryByText("B only")).toBeNull(); await screen.findByText("other endpoint");
});

it("Refresh always requests new data without treating the previous statistics as current", async () => {
  let finish!: (r: Response) => void; let round = 0;
  const calls = backend(url => url.pathname === "/api/test-analytics" ? ++round === 1 ? response({ value: "old totals" }) : new Promise(resolve => { finish = resolve; }) : undefined);
  render(tree()); await screen.findByText("old totals"); fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(screen.queryByText("old totals")).toBeNull(); await waitFor(() => expect(finish).toBeTypeOf("function"));
  await act(async () => finish(response({ value: "updated totals" })));
  expect(await screen.findByText("updated totals")).toBeVisible(); expect(calls).toHaveBeenCalledTimes(2);
});

it.each([401, 403, 503])("failed refresh (%s) reports the error and cannot silently reuse old results", async status => {
  let fail = false;
  backend(url => url.pathname === "/api/test-analytics" ? fail ? response({ detail: "Read failed" }, status) : response({ value: "old totals" }) : undefined);
  render(tree()); await screen.findByText("old totals"); fail = true; fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Read failed"); expect(screen.queryByText("old totals")).toBeNull();
  fail = false; fireEvent.click(screen.getByRole("button", { name: "Thử lại" })); await screen.findByText("old totals");
});

it("reopening after an API failure still calls the source and can recover", async () => {
  let fail = true;
  const calls = backend(url => url.pathname === "/api/test-analytics" ? response(fail ? { detail: "Unavailable" } : { value: "recovered" }, fail ? 503 : 200) : undefined);
  const view = render(tree()); await screen.findByRole("alert"); view.unmount(); fail = false; render(tree());
  await screen.findByText("recovered"); expect(calls).toHaveBeenCalledTimes(2);
});

it.each([200, 503])("a late response (%s) and its cleanup cannot overwrite newer filter results", async status => {
  let finish!: (r: Response) => void; let oldSignal!: AbortSignal;
  backend((url, request) => url.pathname === "/api/test-analytics" ? url.searchParams.get("filter") === "A"
    ? (oldSignal = request.signal!, new Promise(resolve => { finish = resolve; })) : response({ value: "B current" }) : undefined);
  const view = render(tree()); await waitFor(() => expect(finish).toBeTypeOf("function")); view.rerender(tree("B"));
  expect(oldSignal.aborted).toBe(true); await screen.findByText("B current");
  await act(async () => finish(response(status === 200 ? { value: "A stale" } : { detail: "Old error" }, status)));
  expect(screen.getByText("B current")).toBeVisible(); expect(screen.queryByText("A stale")).toBeNull(); expect(screen.queryByRole("alert")).toBeNull();
});

it("late success cannot end the newer request's loading state", async () => {
  const finish: Record<string, (r: Response) => void> = {};
  backend(url => url.pathname === "/api/test-analytics" ? new Promise(resolve => { finish[url.searchParams.get("filter")!] = resolve; }) : undefined);
  const view = render(tree()); await waitFor(() => expect(finish.A).toBeTypeOf("function")); view.rerender(tree("B"));
  await waitFor(() => expect(finish.B).toBeTypeOf("function")); await act(async () => finish.A(response({ value: "A stale" })));
  expect(screen.getByText("Đang tải dữ liệu…")).toBeVisible(); expect(document.querySelector("output")).toBeNull();
  await act(async () => finish.B(response({ value: "B current" }))); await screen.findByText("B current");
});

it("a hung request times out, aborts, rejects its eventual response and permits retry", async () => {
  vi.useFakeTimers(); let hang = true; let signal!: AbortSignal; let finish!: (r: Response) => void;
  backend((url, request) => url.pathname === "/api/test-analytics" ? hang
    ? (signal = request.signal!, new Promise(resolve => { finish = resolve; })) : response({ value: "after timeout" }) : undefined);
  render(tree()); await act(async () => {}); await act(async () => vi.advanceTimersByTimeAsync(ANALYTICS_TIMEOUT_MS));
  expect(signal.aborted).toBe(true); expect(screen.getByRole("alert")).toHaveTextContent("quá thời gian chờ"); expect(screen.queryByText("Đang tải dữ liệu…")).toBeNull();
  await act(async () => finish(response({ value: "late timeout result" }))); expect(screen.queryByText("late timeout result")).toBeNull();
  hang = false; await act(async () => fireEvent.click(screen.getByRole("button", { name: "Thử lại" }))); expect(screen.getByText("after timeout")).toBeVisible();
});

it("account, permission and screen changes request independently and discard prior results", async () => {
  let round = 0;
  const calls = backend(url => url.pathname === "/api/test-analytics" ? response({ value: `response ${++round}` }) : undefined);
  const view = render(tree()); await screen.findByText("response 1");
  view.rerender(tree("A", { ...user, id: 8 })); expect(screen.queryByText("response 1")).toBeNull(); await screen.findByText("response 2");
  view.rerender(tree("A", { ...user, id: 8, permissions: ["feature.disease_analytics"] })); expect(screen.queryByText("response 2")).toBeNull(); await screen.findByText("response 3");
  view.rerender(tree("A", user, "/api/test-analytics", "icd-monthly")); await screen.findByText("response 4"); expect(calls).toHaveBeenCalledTimes(4);
});

function VerifiedProbe() {
  const identity = useOperator();
  return identity.operator ? <><button onClick={identity.revalidate}>Revalidate permissions</button><AnalyticsReadScope user={identity.operator} screen="icd-seasonal"><Probe /></AnalyticsReadScope></> : null;
}
it("same-token permission revalidation discards the old request result", async () => {
  let permissions: string[] = []; let round = 0;
  backend(url => url.pathname === "/api/auth/me" ? response({ ...operator, permissions }) : url.pathname === "/api/test-analytics" ? response({ value: `grant response ${++round}` }) : undefined);
  localStorage.setItem("sd_token", "same-token"); render(<IdentityScope><VerifiedProbe /></IdentityScope>);
  await screen.findByText("grant response 1"); permissions = ["feature.disease_analytics"];
  fireEvent.click(screen.getByRole("button", { name: "Revalidate permissions" })); await screen.findByText("grant response 2"); expect(screen.queryByText("grant response 1")).toBeNull();
});

it("no Analytics response is written to persistent browser storage", async () => {
  backend(url => url.pathname === "/api/test-analytics" ? response({ value: "TRANSIENT_HOSPITAL_RESULT" }) : undefined);
  render(tree()); await screen.findByText("TRANSIENT_HOSPITAL_RESULT");
  expect(JSON.stringify(localStorage)).not.toContain("TRANSIENT_HOSPITAL_RESULT"); expect(sessionStorage.length).toBe(0);
});

it("a real ICD screen sees changed source totals after navigation and preserves its restored filters", async () => {
  let total = 2;
  const calls = backend(url => url.pathname === "/api/analytics/diseases/seasonal" ? response({ ...icdResult("seasonal", url.searchParams.getAll("codes")), total_encounters: total }) : undefined);
  // The first visit includes the lazy route/charts import; await readiness before testing refetches.
  const view = mount("icd-seasonal"); await selectIcdCodes(["G01*"]);
  await pickManualPeriod("Từ kỳ", "2025-01");await screen.findByTestId("icd-total");calls.mockClear();
  fireEvent.click(screen.getByRole("link", { name: "Tổng quan" })); await screen.findByRole("heading", { level: 1, name: "Tổng quan" });
  total = 17; // Simulate a changed API result after import; no real database is touched.
  fireEvent.click(screen.getByRole("link", { name: "Bệnh cụ thể theo mùa" }));
  await waitFor(() => expect(screen.getByTestId("icd-total")).toHaveTextContent("17"));
  expect(screen.getByRole("list", { name: "Mã bệnh đã chọn" })).toHaveTextContent("G01*"); expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("01/2025");
  total = 21; fireEvent.click(screen.getByRole("button", { name: "Làm mới số liệu" })); await waitFor(() => expect(screen.getByTestId("icd-total")).toHaveTextContent("21"));
  const requests = calls.mock.calls.filter(([url]) => String(url).includes("/api/analytics/diseases/seasonal?"));
  expect(requests).toHaveLength(2); expect(requests.every(([url]) => new URL(String(url), "http://localhost").searchParams.getAll("codes")[0] === "G01*")).toBe(true);
  view.unmount();
});

it.each([
  ["seasonal", "Phân tích theo mùa"], ["age-analysis", "Phân tích độ tuổi"],
  ["monthly-disease-analysis", "Nhóm bệnh theo tháng"], ["gender-analysis", "Phân tích giới tính"],
  ["disease-trend-analysis", "Xu hướng nhóm bệnh"], ["areas", "Khu vực"],
  ["icd-seasonal", "Bệnh cụ thể theo mùa"], ["icd-age", "Bệnh cụ thể theo độ tuổi"],
  ["icd-monthly", "Bệnh cụ thể theo tháng"], ["icd-gender", "Bệnh cụ thể theo giới tính"],
  ["icd-trend", "Xu hướng bệnh cụ thể"], ["icd-areas", "Bệnh cụ thể theo khu vực"],
])("%s always refetches when returning even within the former 60-second window", async (page, label) => {
  const calls = backend(url => /^\/api\/analytics\/diseases\/(seasonal|age|monthly|gender|trend|areas)$/.test(url.pathname)
    ? response(icdResult(url.pathname.split("/").at(-1) as DiseaseView, url.searchParams.getAll("codes"))) : undefined);
  mount(page); if (page.startsWith("icd-")) await selectIcdCodes(["G01"]);
  await screen.findByRole("heading", { name: label, level: 1 });
  await waitFor(() => { expect(screen.queryByText("Đang mở trang…")).toBeNull(); expect(screen.queryAllByText("Đang tải dữ liệu…")).toHaveLength(0); });
  const first = calls.mock.calls.map(([url]) => String(url)).filter(url => !url.startsWith("/api/auth/") && !url.startsWith("/api/notifications") &&
    (!page.startsWith("icd-") || url.includes("/diseases/options") || new URL(url,"http://localhost").searchParams.get("codes") === "G01"));
  fireEvent.click(screen.getByRole("link", { name: "Tổng quan" })); await screen.findByRole("heading", { name: "Tổng quan", level: 1 });
  await waitFor(() => expect(screen.queryAllByText("Đang tải dữ liệu…")).toHaveLength(0));
  const before = calls.mock.calls.length; fireEvent.click(screen.getByRole("link", { name: label }));
  await waitFor(() => { expect(calls.mock.calls.length).toBeGreaterThan(before); expect(screen.queryAllByText("Đang tải dữ liệu…")).toHaveLength(0); });
  const after = calls.mock.calls.slice(before).map(([url]) => String(url)).filter(url => !url.startsWith("/api/notifications"));
  if (page.startsWith("icd-")) {
    const sourcePeriods = "/api/analytics/diseases/monthly?include_unknown_age=true";
    expect(after.filter(url => url === sourcePeriods)).toHaveLength(1);
    expect(after.filter(url => url !== sourcePeriods)).toEqual(first);
  } else expect(after).toEqual(first);
  expect(screen.queryByRole("alert")).toBeNull();
});
