import { pickManualPeriod } from "./backendScenario";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ManagementApplication from "../application/ManagementApplication";
import { AnalyticsFilterScope, ScreenStateScope, screenStorageKey, useSavedState, stateRules as rules } from "../state/screenState";
import { RecordGrid } from "../interface/RecordGrid";
import { ChartDisplay, timelineViews } from "../interface/ChartDisplay";
import { backend, mount, operator, prepareDom, response } from "./backendScenario";
import { icdDiseases, icdResult, icdOverview } from "./diseaseScenario";
import type { DiseaseView } from "../analytics/diseases/diseaseApi";
import { gateway } from "../network/client";

beforeEach(prepareDom);
afterEach(() => { cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();gateway.identify(null); });
const key=(page:string,user=7)=>screenStorageKey(user,page);
const saved=(page:string,values:unknown,user=7)=>localStorage.setItem(key(page,user),JSON.stringify({version:1,values}));
function setup(extra?:Parameters<typeof backend>[0]) {
  return backend((url,init)=>extra?.(url,init) || (url.pathname === "/api/analytics/diseases" ? response({items:[{...icdDiseases[0],icd_code:"J18.9"},...icdDiseases],total:7})
    : /^\/api\/analytics\/diseases\/(seasonal|age|monthly|gender|trend|areas)$/.test(url.pathname)
      ? response(url.searchParams.has("codes") ? icdResult(url.pathname.split("/").at(-1) as DiseaseView,url.searchParams.getAll("codes")) : icdOverview(url.pathname.split("/").at(-1) as DiseaseView)) : undefined));
}
async function choose(code:string) {
  const summary=await screen.findByText("Chọn mã bệnh",{exact:false,selector:"summary span"},{timeout:5000});
  if(!summary.closest("details")!.open)fireEvent.click(summary.closest("summary")!);
  const check=await screen.findByRole("checkbox",{name:new RegExp("^"+code.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+" ")});
  fireEvent.click(check);fireEvent.click(screen.getByRole("button",{name:"Xong"}));await screen.findByTestId("icd-total");
}
async function go(label:string) { fireEvent.click(screen.getByRole("link",{name:label}));await waitFor(()=>expect(screen.queryByText("Đang mở trang…")).toBeNull()); }

it("J18.9 and time filters survive navigation but a fresh app requests unfiltered overview",async()=>{
  const calls=setup();mount("icd-seasonal");await choose("J18.9");
  await pickManualPeriod("Từ kỳ", "2025-01");
  await go("Tổng quan");await screen.findByRole("heading",{level:1,name:"Tổng quan"});
  await go("Bệnh cụ thể theo mùa");
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("2");
  expect(screen.getByRole("list",{name:"Mã bệnh đã chọn"})).toHaveTextContent("J18.9");
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("01/2025");
  cleanup();calls.mockClear();render(<ManagementApplication/>);
  await screen.findByTestId("icd-total");
  const requests=calls.mock.calls.filter(([url])=>String(url).includes("/diseases/seasonal?"));
  expect(requests).toHaveLength(1);expect(String(requests[0][0])).not.toContain("codes=");expect(String(requests[0][0])).not.toContain("from_period=");
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  expect(screen.queryByRole("list",{name:"Mã bệnh đã chọn"})).toBeNull();
});

it("six ICD views have independent keys and keep G01/G01* and dagger codes distinct",async()=>{
  setup();mount("icd-seasonal");await choose("G01*");await choose("A17.0†");
  await go("Bệnh cụ thể theo tháng");await choose("G01");
  await go("Bệnh cụ thể theo mùa");await screen.findByTestId("icd-total");
  expect(screen.getByRole("list",{name:"Mã bệnh đã chọn"})).toHaveTextContent("G01*");
  expect(screen.getByRole("list",{name:"Mã bệnh đã chọn"})).toHaveTextContent("A17.0†");
  expect(localStorage.getItem(key("icd-seasonal")) || "").not.toContain('"codes"');
  expect(localStorage.getItem(key("icd-monthly")) || "").not.toContain('"codes"');
  await go("Bệnh cụ thể theo tháng");await screen.findByTestId("icd-total");
  expect(screen.getByRole("list",{name:"Mã bệnh đã chọn"})).toHaveTextContent("G01");
  expect(screen.getByRole("list",{name:"Mã bệnh đã chọn"})).not.toHaveTextContent("G01*");
});

it("Clear filters removes the whole page store and URL; reload never resurrects selections",async()=>{
  setup();mount("icd-seasonal");await choose("J18.9");
  await pickManualPeriod("Từ kỳ", "2025-01");
  fireEvent.click(screen.getByRole("button",{name:"Đặt lại mặc định"}));
  expect(await screen.findByTestId("icd-mode")).toHaveTextContent("Tổng quan · Top 5");
  expect(localStorage.getItem(key("icd-seasonal"))).toBeNull();
  expect(new URLSearchParams(location.search).getAll("icd")).toEqual([]);
  cleanup();render(<ManagementApplication/>);
  await screen.findByTestId("icd-total");
  expect(localStorage.getItem(key("icd-seasonal"))).toBeNull();
});

it("two accounts never share page state or inherit each other's ICD URL",async()=>{
  let id=7;setup(url=>url.pathname==="/api/auth/me"?response({...operator,id}):undefined);
  mount("icd-seasonal");await choose("J18.9");
  id=8;act(()=>{localStorage.setItem("sd_token","second-user");window.dispatchEvent(new StorageEvent("storage",{key:"sd_token"}));});
  await waitFor(()=>expect(screen.getByTestId("icd-mode")).toHaveTextContent("Tổng quan · Top 5"));
  expect(new URLSearchParams(location.search).getAll("icd")).toEqual([]);
  await choose("G01*");
  expect(localStorage.getItem(key("icd-seasonal",8)) || "").not.toContain('"codes"');
  id=7;act(()=>{localStorage.setItem("sd_token","first-user");window.dispatchEvent(new StorageEvent("storage",{key:"sd_token"}));});
  await screen.findByTestId("icd-total");expect(screen.queryByRole("list",{name:"Mã bệnh đã chọn"})).toBeNull();
  expect(screen.getByTestId("icd-mode")).toHaveTextContent("Tổng quan · Top 5");
});

it.each(["{not json",JSON.stringify({version:99,values:{selection:{codes:["G01"]}}}),JSON.stringify({version:1,values:{selection:{codes:"G01",min:-1}}})])(
 "old or malformed Analytics storage is ignored before the first request (%s)",async raw=>{
  const calls=setup();localStorage.setItem(key("icd-seasonal"),raw);mount("icd-seasonal");
  await screen.findByTestId("icd-total");
  expect(screen.queryByText(/Một số lựa chọn đã lưu/)).toBeNull();
  expect(localStorage.getItem(key("icd-seasonal"))).toBeNull();
  expect(calls.mock.calls.some(([url])=>String(url).includes("/diseases/seasonal?")&&!String(url).includes("codes="))).toBe(true);
});

it("a retired legacy group selection is ignored without requesting it",async()=>{
  saved("disease-trend-analysis",{groups:["No longer in catalogue"]});const calls=setup();mount("disease-trend-analysis");
  await screen.findByRole("heading",{level:1,name:"Xu hướng nhóm bệnh"});
  await waitFor(()=>expect(calls.mock.calls.some(([url])=>String(url).includes("/api/dashboard/disease-trend"))).toBe(true));
  expect(calls.mock.calls.some(([url])=>String(url).includes("No+longer")||String(url).includes("No%20longer"))).toBe(false);
});

it("group analytics also restore range and reset without affecting another screen",async()=>{
  setup();mount("age-analysis");
  fireEvent.change(await screen.findByLabelText("Từ tháng tuổi"),{target:{value:"0"}});
  fireEvent.change(screen.getByLabelText("Đến tháng tuổi"),{target:{value:"12"}});
  await go("Phân tích theo mùa");
  fireEvent.change(await screen.findByLabelText("Mùa"),{target:{value:"Mùa khô"}});
  await go("Phân tích độ tuổi");expect(await screen.findByLabelText("Đến tháng tuổi")).toHaveValue(12);
  fireEvent.click(screen.getByRole("button",{name:"Đặt lại mặc định"}));
  expect(await screen.findByLabelText("Đến tháng tuổi")).toHaveValue(null);
  expect(localStorage.getItem(key("age-analysis"))).toBeNull();
  expect(localStorage.getItem(key("seasonal"))).toBeNull();
  await go("Phân tích theo mùa");expect(await screen.findByLabelText("Mùa")).toHaveValue("Mùa khô");
});

it("table search, sort, page and size restore together using a stable key",async()=>{
  const records=Array.from({length:35},(_,i)=>({name:`Item ${String(i).padStart(2,"0")}`,count:i}));
  const columns=[{key:"name" as const,label:"Name"},{key:"count" as const,label:"Count"}];
  const view=(open=true)=> <AnalyticsFilterScope userId={7}>{open && <ScreenStateScope userId={7} screen="age-analysis"><RecordGrid stateKey="stable-grid" title="Rows" records={records} columns={columns}/></ScreenStateScope>}</AnalyticsFilterScope>;
  const app=render(view());fireEvent.change(screen.getByLabelText("Tìm trong Rows"),{target:{value:"Item"}});
  fireEvent.change(screen.getByLabelText("Rows · Số dòng mỗi trang"),{target:{value:"10"}});
  fireEvent.click(screen.getByRole("button",{name:"Count"}));fireEvent.click(screen.getByRole("button",{name:"Trang sau"}));
  app.rerender(view(false));app.rerender(view());expect(screen.getByLabelText("Tìm trong Rows")).toHaveValue("Item");
  expect(screen.getByLabelText("Rows · Số dòng mỗi trang")).toHaveValue("10");
  expect(screen.getByRole("columnheader",{name:"Count"})).toHaveAttribute("aria-sort","ascending");
  expect(screen.getByText("Item 10")).toBeVisible();expect(screen.queryByText("Item 00")).toBeNull();
});

it("chart type persists using an explicit component key",()=>{
  const view=()=> <ScreenStateScope userId={7} screen="dashboard"><ChartDisplay stateKey="timeline" title="Chart" views={timelineViews} records={[{label:"2025-01",n:12}]} dimensions={[{key:"n",label:"Encounters"}]}/></ScreenStateScope>;
  render(view());fireEvent.change(screen.getByLabelText("Kiểu biểu đồ · Chart"),{target:{value:"area"}});
  cleanup();render(view());expect(screen.getByLabelText("Kiểu biểu đồ · Chart")).toHaveValue("area");
});

it.each(["users","data-import","account"])("sensitive table search and responses are never persisted on %s",page=>{
  render(<ScreenStateScope userId={7} screen={page}><RecordGrid stateKey="private" title="Private" records={[{name:"PRIVATE_PATIENT_RESPONSE"}]} columns={[{key:"name",label:"Name"}]}/></ScreenStateScope>);
  fireEvent.change(screen.getByLabelText("Tìm trong Private"),{target:{value:"SENSITIVE_SEARCH"}});
  const state=localStorage.getItem(key(page))||"";expect(state).not.toContain("SENSITIVE_SEARCH");expect(state).not.toContain("PRIVATE_PATIENT_RESPONSE");
});

it("unsaved profile data is not stored and navigation can be cancelled",async()=>{
  setup();mount("account");const confirm=vi.spyOn(window,"confirm").mockReturnValue(false);
  fireEvent.change(await screen.findByLabelText("Họ tên"),{target:{value:"PRIVATE_UNSAVED_NAME"}});
  fireEvent.click(screen.getByRole("link",{name:"Tổng quan"}));
  expect(confirm).toHaveBeenCalled();expect(screen.getByLabelText("Họ tên")).toHaveValue("PRIVATE_UNSAVED_NAME");
  expect([...Array(localStorage.length)].map((_,i)=>localStorage.key(i)).filter(k=>k?.startsWith("graduation:admin-ui:")).map(k=>localStorage.getItem(k!)).join("")).not.toContain("PRIVATE_UNSAVED_NAME");
  confirm.mockReturnValue(true);await go("Tổng quan");await screen.findByRole("heading",{level:1,name:"Tổng quan"});
});

it("quota failure keeps the current UI usable and provides a notice",async()=>{
  const original=Storage.prototype.setItem;vi.spyOn(Storage.prototype,"setItem").mockImplementation(function(k,v){if(k.startsWith("graduation:admin-ui:"))throw new DOMException("Full","QuotaExceededError");return original.call(this,k,v);});
  function PersistentProbe(){const [value,change]=useSavedState("period","",rules.period);return <input aria-label="Persistent period" value={value} onChange={e=>change(e.target.value)}/>;}
  render(<ScreenStateScope userId={7} screen="reports"><PersistentProbe/></ScreenStateScope>);
  fireEvent.change(screen.getByLabelText("Persistent period"),{target:{value:"2025-01"}});
  expect(screen.getByLabelText("Persistent period")).toHaveValue("2025-01");expect(await screen.findByText(/Một số lựa chọn đã lưu/)).toBeVisible();
});

it("a page denied by current permissions never restores or requests its stored filters",async()=>{
  saved("icd-seasonal",{selection:{codes:["J18.9"]}});
  const calls=setup(url=>url.pathname==="/api/auth/me"?response({...operator,role:"staff",permissions:[]}):undefined);
  mount("icd-seasonal");expect(await screen.findByRole("alert")).toHaveTextContent("chưa được cấp quyền");
  expect(calls.mock.calls.map(([url])=>new URL(String(url),"http://localhost").pathname).sort())
    .toEqual(["/api/auth/me","/api/notifications/unread-count"]);expect(screen.queryByTestId("icd-total")).toBeNull();
});

it("report switching restores a usable disclosure without changing requests",async()=>{
  setup();mount("reports");await screen.findByLabelText("Tổng quan báo cáo");
  fireEvent.click(screen.getByRole("button",{name:"Xem số liệu · Bảng báo cáo"}));
  fireEvent.change(screen.getByLabelText("Loại báo cáo"),{target:{value:"annual"}});
  await waitFor(()=>expect(screen.queryByText("Đang tải dữ liệu…")).toBeNull());
  expect(await screen.findByRole("button",{name:"Thu gọn số liệu · Bảng báo cáo"})).toHaveAttribute("aria-expanded","true");
  expect(await screen.findByLabelText("Tổng quan báo cáo")).toBeVisible();
});
