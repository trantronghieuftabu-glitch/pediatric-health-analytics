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
  confirm();await screen.findByText("Đã tạm ẩn toàn bộ tài liệu với phụ huynh.");
  fireEvent.click(await screen.findByRole("button",{name:"Hiện lại theo cấu hình"}));confirm();
  await screen.findByText("Đã khôi phục hiển thị theo cấu hình riêng.");
  expect(requests.mock.calls.filter(([,request])=>request.method==="PATCH").map(([url])=>url)).toEqual([root+"/settings",root+"/settings"]);
});

it("a failed global pause stays open and never claims success",async()=>{
  backend((url,request)=>url.pathname===root+"/settings" && request.method==="PATCH" ? response({detail:{code:"BIBLIOGRAPHY_CONFLICT",message:"Trạng thái đã thay đổi."}},409):undefined);
  mount("medical-knowledge");fireEvent.click(await screen.findByRole("button",{name:"Tạm ẩn toàn bộ"}));confirm();
  expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("Trạng thái đã thay đổi");
  expect(screen.queryByText("Đã tạm ẩn toàn bộ tài liệu với phụ huynh.")).toBeNull();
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

it("manual URL requires topic attestation and retains input on API failure",async()=>{
  const requests=backend((url,request)=>url.pathname===root+"/9/documents/manual" && request.method==="POST" ? response({detail:{message:"URL đã có metadata khác."}},422):undefined);
  mount("medical-knowledge");await openTopic();fireEvent.click(screen.getByRole("button",{name:"Thêm nguồn bằng URL"}));
  const dialog=screen.getByRole("dialog");const view=within(dialog);
  fireEvent.change(view.getByLabelText("Tiêu đề bài viết"),{target:{value:"Nguồn chuyên môn"}});
  fireEvent.change(view.getByLabelText("URL"),{target:{value:"https://university.example/health"}});
  fireEvent.change(view.getByLabelText("Tên nguồn / tổ chức"),{target:{value:"Trường đại học"}});
  expect(view.getByRole("button",{name:"Xác nhận"})).toBeDisabled();
  fireEvent.click(view.getByRole("checkbox"));confirm();
  expect(await view.findByRole("alert")).toHaveTextContent("URL đã có metadata khác");
  expect(view.getByLabelText("Tiêu đề bài viết")).toHaveValue("Nguồn chuyên môn");
  expect(view.getByRole("checkbox")).toBeChecked();
  expect(screen.queryByText("Đã thêm nguồn tham khảo.")).toBeNull();
  const sent=requests.mock.calls.find(([url,request])=>String(url).endsWith("/documents/manual") && request.method==="POST")![1];
  expect(JSON.parse(String(sent.body))).toMatchObject({confirms_topic_relevance:true,title:"Nguồn chuyên môn",organization:"Trường đại học"});
  expect(JSON.parse(String(sent.body))).not.toHaveProperty("actor_id");
});

it("manual URL success closes the dialog only after the actual API response",async()=>{
  backend((url,request)=>url.pathname===root+"/9/documents/manual" && request.method==="POST" ? response({source_id:30},201):undefined);
  mount("medical-knowledge");await openTopic();fireEvent.click(screen.getByRole("button",{name:"Thêm nguồn bằng URL"}));
  const view=within(screen.getByRole("dialog"));
  for(const [label,value] of [["Tiêu đề bài viết","Tài liệu"],["URL","https://hospital.example/guide"],["Tên nguồn / tổ chức","Bệnh viện"]])fireEvent.change(view.getByLabelText(label),{target:{value}});
  fireEvent.click(view.getByRole("checkbox"));confirm();
  expect(await screen.findByText("Đã thêm nguồn tham khảo.")).toBeVisible();expect(screen.queryByRole("dialog")).toBeNull();
});

it("granted Staff can manage references but cannot see the global pause action",async()=>{
  backend(url=>url.pathname==="/api/auth/me" ? response({...operator,role:"staff",permissions:["feature.medical_references"]}):undefined);
  mount("medical-knowledge");await openTopic();
  expect(screen.getByRole("button",{name:"Thêm nguồn bằng URL"})).toBeVisible();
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
