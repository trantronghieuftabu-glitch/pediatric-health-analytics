import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backend, mount, operator, prepareDom, response, topic } from "./backendScenario";
import { bibliographyTime } from "../knowledge/bibliographyPresentation";

beforeEach(prepareDom);
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
const root="/api/medical-knowledge/reference-topics";
const confirm=(name?:string)=>fireEvent.click(within(screen.getByRole("dialog",{name})).getByRole("button",{name:"Xác nhận"}));
async function openTopic(){fireEvent.click(await screen.findByRole("button",{name:"Tài liệu"}));await screen.findByText("Hiển thị chủ đề đang bật");}

it("global pause requires confirmation and sends only its independent CAS state",async()=>{
  let paused=false,version=1;
  const requests=backend((url,request)=>{
    if(url.pathname===root+"/settings"){
      if(request.method==="PATCH"){const body=JSON.parse(String(request.body));expect(body).toEqual({paused:!paused,expected_version:version});paused=body.paused;version++;}
      return response({paused,version});
    }
  });mount("medical-knowledge");
  fireEvent.click(await screen.findByRole("button",{name:"Tạm ẩn với phụ huynh"}));
  expect(requests.mock.calls.every(([,request])=>request.method==="GET")).toBe(true);
  confirm();await screen.findByText("Đã tạm ẩn tài liệu theo chủ đề với phụ huynh.");
  fireEvent.click(await screen.findByRole("button",{name:"Khôi phục hiển thị"}));confirm();
  await screen.findByText("Đã khôi phục hiển thị theo cấu hình riêng.");
  expect(requests.mock.calls.filter(([,request])=>request.method==="PATCH").map(([url])=>url)).toEqual([root+"/settings",root+"/settings"]);
});

it("a failed global pause stays open and never claims success",async()=>{
  backend((url,request)=>url.pathname===root+"/settings" && request.method==="PATCH" ? response({detail:{code:"BIBLIOGRAPHY_CONFLICT",message:"Trạng thái đã thay đổi."}},409):undefined);
  mount("medical-knowledge");fireEvent.click(await screen.findByRole("button",{name:"Tạm ẩn với phụ huynh"}));confirm();
  expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("Trạng thái đã thay đổi");
  expect(screen.queryByText("Đã tạm ẩn tài liệu theo chủ đề với phụ huynh.")).toBeNull();
});

it("topic visibility is confirmed separately from individual document visibility",async()=>{
  const requests=backend((url,request)=>url.pathname===root+"/9/visibility" && request.method==="PATCH" ? response({enabled:false,visibility_version:1}):undefined);
  mount("medical-knowledge");await openTopic();
  expect(screen.getByText("Tổng tài liệu liên kết").parentElement).toHaveTextContent("1");
  fireEvent.click(screen.getByRole("button",{name:"Tắt hiển thị chủ đề"}));confirm("Tắt hiển thị chủ đề?");
  await waitFor(()=>expect(screen.queryByRole("dialog",{name:"Tắt hiển thị chủ đề?"})).toBeNull());
  const writes=requests.mock.calls.filter(([,request])=>request.method==="PATCH");
  expect(writes).toHaveLength(1);expect(writes[0][0]).toBe(root+"/9/visibility");
  expect(JSON.parse(String(writes[0][1].body))).toEqual({enabled:false,expected_version:0});
});

it("keeps automated Topic controls and removes manual URL entry",async()=>{
  const requests=backend();
  mount("medical-knowledge");await openTopic();
  expect(screen.queryByRole("button",{name:"Thêm nguồn bằng URL"})).toBeNull();
  expect(screen.getByRole("button",{name:"Tắt hiển thị chủ đề"})).toBeVisible();
  expect(requests.mock.calls.every(([url])=>!String(url).endsWith("/documents/manual"))).toBe(true);
});

it("selects a Topic group in the modal by its report code and submits its original ID", async () => {
  const groups = [{ id: "169", name: "Các bệnh viêm phổi" }, { id: "42", name: "Các bệnh đường ruột" }];
  const requests = backend((url, request) => {
    if (url.pathname === "/api/medical-knowledge/options") return response({
      disease_groups: groups, explanation_factors: [{ type: "WEATHER", key: "temperature", label_vi: "Nhiệt độ", values: [] }],
    });
    if (url.pathname === "/api/public/weather-options") return response({ disease_catalog: [
      { disease_group_id: "169", disease_group_name: "Các bệnh viêm phổi - Pneumonia", report_group_code: "J12-J18" },
      { disease_group_id: "42", disease_group_name: "Các bệnh đường ruột - Intestinal diseases", report_group_code: "A00-A09" },
    ] });
    if (url.pathname === root && request.method === "POST") return response({}, 201);
  });
  mount("medical-knowledge");
  const create = await screen.findByRole("button", { name: "Thêm chủ đề" });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  const editor = screen.getByRole("dialog", { name: "Tạo chủ đề tài liệu" });
  const trigger = within(editor).getByRole("button", { name: "Nhóm bệnh Các bệnh viêm phổi" });
  fireEvent.click(trigger);
  const popup = within(editor).getByRole("dialog", { name: "Nhóm bệnh" });
  const search = within(popup).getByRole("textbox", { name: "Tìm nhóm bệnh" });
  fireEvent.change(search, { target: { value: "a08.0" } });
  expect(await within(popup).findByRole("option", { name: /Các bệnh đường ruột/ })).toBeVisible();
  fireEvent.keyDown(search, { key: "ArrowDown" });
  fireEvent.keyDown(document.activeElement!, { key: "Enter" });
  expect(within(editor).queryByRole("dialog")).toBeNull();
  expect(trigger).toHaveTextContent("Các bệnh đường ruột");
  fireEvent.click(trigger);
  expect(within(within(editor).getByRole("dialog", { name: "Nhóm bệnh" })).getByRole("option", { selected: true })).toHaveTextContent("Các bệnh đường ruột");
  fireEvent.keyDown(within(editor).getByRole("textbox", { name: "Tìm nhóm bệnh" }), { key: "Escape" });
  expect(editor).toBeVisible();
  fireEvent.change(within(editor).getByLabelText("Tiêu đề chủ đề (không bắt buộc)"), { target: { value: "Topic thử nghiệm" } });
  fireEvent.click(within(editor).getByRole("button", { name: "Xác nhận" }));
  await waitFor(() => expect(requests.mock.calls.find(([url, request]) => url === root && request.method === "POST")).toBeDefined());
  const request = requests.mock.calls.find(([url, request]) => url === root && request.method === "POST")![1];
  expect(JSON.parse(String(request.body))).toMatchObject({ disease_group_id: "42", factor_type: "WEATHER", factor_key: "temperature", factor_value: null });
});

it("adds, edits visibility and confirms removal of a link in the disease library",async()=>{
  const library="/api/admin/parent-disease-references";
  const target=library+"/169";
  let rows: Record<string, unknown>[]=[];
  const requests=backend((url,request)=>{
    if(url.pathname===library+"/groups")return response([{disease_group_id:"169",disease_name:"Nhóm kiểm thử"}]);
    if(url.pathname===target && request.method==="GET")return response(rows);
    if(url.pathname===target && request.method==="POST"){
      const body=JSON.parse(String(request.body));
      expect(body).not.toHaveProperty("topic_id");
      rows=[{...body,disease_group_id:"169",id:2,version:1}];
      return response(rows[0],201);
    }
    if(url.pathname===target+"/2" && request.method==="PATCH"){
      const body=JSON.parse(String(request.body));
      expect(body).toMatchObject({visible:true,expected_version:1});
      rows=[{...rows[0],...body,version:2}];
      return response(rows[0]);
    }
    if(url.pathname===target+"/2" && request.method==="DELETE"){
      expect(url.searchParams.get("expected_version")).toBe("2");
      rows=[];return new Response(null,{status:204});
    }
  });
  mount("parent-disease-references");
  fireEvent.click(await screen.findByRole("button", { name: /Nhóm bệnh Chọn nhóm bệnh/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Tìm nhóm bệnh" }), { target: { value: "169" } });
  fireEvent.click(within(screen.getByRole("dialog", { name: "Nhóm bệnh" })).getByRole("option"));
  fireEvent.click(await screen.findByRole("button",{name:"Thêm liên kết"}));
  const view=within(screen.getByRole("dialog"));
  for(const [label,value] of [["Tiêu đề","Tài liệu"],["URL HTTPS","https://hospital.example/guide"],["Đơn vị phát hành","Nguồn thử nghiệm"]]){
    fireEvent.change(view.getByLabelText(label),{target:{value}});
  }
  confirm();await screen.findByText("Đã lưu liên kết.");
  fireEvent.click(await screen.findByRole("button",{name:"Sửa"}));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("checkbox"));
  confirm();await screen.findByText("Đang hiển thị");
  fireEvent.click(screen.getByRole("button",{name:"Gỡ"}));
  expect(requests.mock.calls.some(([,request])=>request.method==="DELETE")).toBe(false);
  confirm();await screen.findByText("Đã gỡ liên kết.");
});

it("saves the global Parent display limit with the current version",async()=>{
  const settings="/api/admin/weather-ai/parent-eligibility/display-settings";
  const requests=backend((url,request)=>{
    if(url.pathname!==settings)return;
    return request.method==="PATCH" ? response({max_groups:8,version:4}) : response({max_groups:5,version:3});
  });
  mount("parent-disease-eligibility");
  const limit=await screen.findByLabelText("Số nhóm bệnh tối đa hiển thị");
  expect(limit).toHaveValue("5");
  fireEvent.change(limit,{target:{value:"8"}});
  fireEvent.click(screen.getByRole("button",{name:"Lưu giới hạn"}));
  await screen.findByText("Đã lưu cấu hình.");
  const [,request]=requests.mock.calls.find(([url,req])=>url===settings && req.method==="PATCH")!;
  expect(JSON.parse(String(request.body))).toEqual({max_groups:8,expected_version:3});
});

it("granted Staff can manage topic visibility without access to the disease group library",async()=>{
  backend(url=>url.pathname==="/api/auth/me" ? response({...operator,role:"staff",permissions:["feature.medical_references"]}):undefined);
  mount("medical-knowledge");await openTopic();
  expect(screen.queryByRole("button",{name:"Thêm nguồn bằng URL"})).toBeNull();
  expect(screen.queryByRole("link",{name:"Tài liệu tham khảo theo nhóm bệnh"})).toBeNull();
  expect(await screen.findByRole("button",{name:"Tạm ẩn với phụ huynh"})).toBeVisible();
  expect(screen.getByRole("button",{name:"Nhật ký hiển thị"})).toBeVisible();
});

it("English uses the same controls and does not expose a fake migration success",async()=>{
  backend((url)=>url.pathname===root+"/settings" ? response({detail:{code:"BIBLIOGRAPHY_SCHEMA_UPGRADE_REQUIRED",message:"Migration v023 is required."}},503):undefined);
  mount("medical-knowledge","en");
  expect(await screen.findByRole("alert")).toHaveTextContent("Migration v023 is required");
  expect(screen.queryByRole("button",{name:"Pause for parents"})).toBeNull();
});

it("audit UTC timestamps are labelled in the local healthcare timezone",()=>{
  expect(bibliographyTime("2026-11-13T07:30:00","vi")).toContain("14:30");
  expect(bibliographyTime("2026-11-13T07:30:00Z","en")).toContain("14:30");
  expect(bibliographyTime("invalid","vi")).toBe("—");
});

it("shows the disease group when title is blank and keeps search, counts and filters server-side", async () => {
  const requests = backend(url => url.pathname === root ? response({
    items: [{ ...topic, title: "", disease_name: "Các bệnh viêm phổi - Pneumonia",
      documents_total: 1, documents_visible_to_parent: 0, bibliography_paused: true }],
    total: 45, summary: { total: 45, with_documents: 12, without_documents: 33 },
  }) : undefined);
  mount("medical-knowledge");
  const list = await screen.findByRole("table", { name: "Danh sách chủ đề" });
  expect(within(list).getByText("Các bệnh viêm phổi")).toBeVisible();
  expect(within(list).getByText("Nhiệt độ")).toBeVisible();
  expect(within(list).getByText("Tạm ẩn toàn bộ")).toBeVisible();
  expect(screen.getByRole("button", { name: "Có tài liệu (12)" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Tất cả (45)" })).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByLabelText("Trạng thái chủ đề")).toHaveValue("active");
  expect(screen.queryByLabelText("Tình trạng tài liệu")).toBeNull();
  expect(screen.getAllByRole("textbox")).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: "Đặt lại mặc định" })).toHaveLength(1);
  const latestTopics = () => requests.mock.calls.map(([input]) => new URL(String(input), "http://localhost")).filter(url => url.pathname === root).at(-1)!;
  expect(Object.fromEntries(latestTopics().searchParams)).toMatchObject({ documents: "with", include_archived: "false" });
  fireEvent.click(screen.getByRole("button", { name: "Chưa có tài liệu (33)" }));
  await waitFor(() => expect(latestTopics().searchParams.get("documents")).toBe("without"));
  fireEvent.click(screen.getByRole("button", { name: "Tất cả (45)" }));
  await waitFor(() => expect(latestTopics().searchParams.has("documents")).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Có tài liệu (12)" }));
  fireEvent.change(screen.getByLabelText("Tìm chủ đề"), {target:{value:"viêm phổi"}});
  fireEvent.change(screen.getByLabelText("Yếu tố"), {target:{value:"temperature"}});
  fireEvent.change(screen.getByLabelText("Trạng thái chủ đề"), {target:{value:"all"}});
  await waitFor(() => {
    expect(Object.fromEntries(latestTopics().searchParams)).toMatchObject({
      search: "viêm phổi", factor_key: "temperature", documents: "with", include_archived: "true", offset: "0",
    });
  });
  expect(requests.mock.calls.some(([path]) => String(path) === root + "/9")).toBe(false);
});

it("opens visibility history on demand and reloads visibility and topic counts without a write", async () => {
  const requests = backend(url => url.pathname === root + "/settings/history" ? response({ events: [] }) : undefined);
  mount("medical-knowledge", "en");
  const controls = await screen.findByRole("region", { name: "Topic reference visibility" });
  const history = await screen.findByRole("button", { name: "Visibility history" });
  const reads = (path: string) => requests.mock.calls.filter(([input]) =>
    new URL(String(input), "http://localhost").pathname === path).length;
  expect(reads(root + "/settings/history")).toBe(0);
  fireEvent.click(history);
  await waitFor(() => expect(reads(root + "/settings/history")).toBe(1));
  await waitFor(() => expect(controls).toHaveTextContent("No changes recorded."));
  const listReads = reads(root);
  fireEvent.click(screen.getByRole("button", { name: "Reload status" }));
  await waitFor(() => expect(reads(root)).toBeGreaterThan(listReads));
  expect(reads(root + "/settings")).toBe(2);
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});
