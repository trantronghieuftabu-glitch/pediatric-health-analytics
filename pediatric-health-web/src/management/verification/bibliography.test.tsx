import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backend, mount, operator, prepareDom, response } from "./backendScenario";
import { bibliographyTime } from "../knowledge/bibliographyPresentation";

beforeEach(prepareDom);
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
const root="/api/medical-knowledge/reference-topics";
const confirm=()=>fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"Xác nhận"}));
async function openTopic(){fireEvent.click(await screen.findByRole("button",{name:"Tài liệu"}));await screen.findByText("Topic đang bật");}

it("global pause requires confirmation and sends only its independent CAS state",async()=>{
  let paused=false,version=1;
  const requests=backend((url,request)=>{
    if(url.pathname===root+"/settings"){
      if(request.method==="PATCH"){const body=JSON.parse(String(request.body));expect(body).toEqual({paused:!paused,expected_version:version});paused=body.paused;version++;}
      return response({paused,version});
    }
  });mount("medical-knowledge");
  fireEvent.click(await screen.findByRole("button",{name:"Tạm ẩn toàn bộ"}));
  expect(requests.mock.calls.every(([,request])=>request.method==="GET")).toBe(true);
  confirm();await screen.findByText("Đã tạm ẩn tài liệu theo Topic với phụ huynh.");
  fireEvent.click(await screen.findByRole("button",{name:"Hiện lại theo cấu hình"}));confirm();
  await screen.findByText("Đã khôi phục hiển thị theo cấu hình riêng.");
  expect(requests.mock.calls.filter(([,request])=>request.method==="PATCH").map(([url])=>url)).toEqual([root+"/settings",root+"/settings"]);
});

it("a failed global pause stays open and never claims success",async()=>{
  backend((url,request)=>url.pathname===root+"/settings" && request.method==="PATCH" ? response({detail:{code:"BIBLIOGRAPHY_CONFLICT",message:"Trạng thái đã thay đổi."}},409):undefined);
  mount("medical-knowledge");fireEvent.click(await screen.findByRole("button",{name:"Tạm ẩn toàn bộ"}));confirm();
  expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("Trạng thái đã thay đổi");
  expect(screen.queryByText("Đã tạm ẩn tài liệu theo Topic với phụ huynh.")).toBeNull();
});

it("topic visibility is confirmed separately from individual document visibility",async()=>{
  const requests=backend((url,request)=>url.pathname===root+"/9/visibility" && request.method==="PATCH" ? response({enabled:false,visibility_version:1}):undefined);
  mount("medical-knowledge");await openTopic();
  expect(screen.getByText(/Tài liệu đang bật \/ tắt/)).toHaveTextContent("1 / 0");
  fireEvent.click(screen.getByRole("button",{name:"Tắt topic"}));confirm();
  await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
  const writes=requests.mock.calls.filter(([,request])=>request.method==="PATCH");
  expect(writes).toHaveLength(1);expect(writes[0][0]).toBe(root+"/9/visibility");
  expect(JSON.parse(String(writes[0][1].body))).toEqual({enabled:false,expected_version:0});
});

it("keeps automated Topic controls and removes manual URL entry",async()=>{
  const requests=backend();
  mount("medical-knowledge");await openTopic();
  expect(screen.queryByRole("button",{name:"Thêm nguồn bằng URL"})).toBeNull();
  expect(screen.getByRole("button",{name:"Tắt topic"})).toBeVisible();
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
  const create = await screen.findByRole("button", { name: "Thêm topic" });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  const editor = screen.getByRole("dialog", { name: "Tạo topic tài liệu" });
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
  fireEvent.change(within(editor).getByLabelText("Tiêu đề topic"), { target: { value: "Topic thử nghiệm" } });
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

it("granted Staff can manage references but cannot see the global pause action",async()=>{
  backend(url=>url.pathname==="/api/auth/me" ? response({...operator,role:"staff",permissions:["feature.medical_references"]}):undefined);
  mount("medical-knowledge");await openTopic();
  expect(screen.queryByRole("button",{name:"Thêm nguồn bằng URL"})).toBeNull();
  expect(screen.queryByRole("link",{name:"Tài liệu tham khảo theo nhóm bệnh"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Tạm ẩn toàn bộ"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Nhật ký"})).toBeNull();
});

it("English uses the same controls and does not expose a fake migration success",async()=>{
  backend((url)=>url.pathname===root+"/settings" ? response({detail:{code:"BIBLIOGRAPHY_SCHEMA_UPGRADE_REQUIRED",message:"Migration v023 is required."}},503):undefined);
  mount("medical-knowledge","en");
  expect(await screen.findByRole("alert")).toHaveTextContent("Migration v023 is required");
  expect(screen.queryByRole("button",{name:"Pause all Parent references"})).toBeNull();
});

it("audit UTC timestamps are labelled in the local healthcare timezone",()=>{
  expect(bibliographyTime("2026-11-13T07:30:00","vi")).toContain("14:30");
  expect(bibliographyTime("2026-11-13T07:30:00Z","en")).toContain("14:30");
  expect(bibliographyTime("invalid","vi")).toBe("—");
});
