import { pickManualPeriod } from "./backendScenario";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ManagementApplication from "../application/ManagementApplication";
import { screenStorageKey } from "../state/screenState";
import { emptySelection } from "../analytics/diseases/diseaseApi";
import { backend, mount, prepareDom, response, selectIcdCodes } from "./backendScenario";
import { accountThemeKey } from "../theme/themes";

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const pages = [
  ["icd-seasonal","Bệnh cụ thể theo mùa","G01*"], ["icd-age","Bệnh cụ thể theo độ tuổi","A17.0†"],
  ["icd-monthly","Bệnh cụ thể theo tháng","G01"], ["icd-gender","Bệnh cụ thể theo giới tính","A91"],
  ["icd-trend","Xu hướng bệnh cụ thể","B02.2"], ["icd-areas","Bệnh cụ thể theo khu vực","G01*"],
] as const;
async function go(label: string) {
  fireEvent.click(screen.getByRole("link", { name: label }));
  await screen.findByTestId("icd-total");
}
const allStorage = () => Array.from({length:localStorage.length},(_,i)=>localStorage.getItem(localStorage.key(i)!)).join("\n");

it("all six screens retain independent RAM choices across repeated navigation without persisting lists or URL codes", async () => {
  backend(); mount("icd-seasonal");
  for (const [page,label,code] of pages) {
    if(page!=="icd-seasonal") await go(label);
    await selectIcdCodes([code]);
    await pickManualPeriod("Từ kỳ", "2025-01");
    await pickManualPeriod("Đến kỳ", "2025-03");
    if(page==="icd-seasonal" || page==="icd-monthly") fireEvent.change(screen.getByLabelText("Năm dữ liệu"),{target:{value:"2025"}});
    if(page==="icd-seasonal") fireEvent.change(screen.getByLabelText("Mùa đã ghi nhận"),{target:{value:"Mùa khô"}});
    if(page==="icd-age") {
      fireEvent.change(screen.getByLabelText("Từ tháng tuổi"),{target:{value:"0"}});
      fireEvent.change(screen.getByLabelText("Đến tháng tuổi"),{target:{value:"12"}});
      fireEvent.click(screen.getByRole("checkbox",{name:"Tính cả lượt chưa có tháng tuổi"}));
    }
    if(page==="icd-gender") fireEvent.change(screen.getByLabelText("Giới tính"),{target:{value:"Nam"}});
    if(page==="icd-areas") fireEvent.change(screen.getByLabelText("Tỉnh/thành phố"),{target:{value:"01"}});
    expect(new URLSearchParams(location.search).has("icd")).toBe(false);
  }
  for (const [page,label,code] of [...pages].reverse()) {
    await go(label);
    expect(screen.getByRole("list",{name:"Mã bệnh đã chọn"}).textContent).toBe(code);
    expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("01/2025");
    expect(screen.getByLabelText("Đến kỳ")).toHaveTextContent("03/2025");
    if(page==="icd-seasonal" || page==="icd-monthly") expect(screen.getByLabelText("Năm dữ liệu")).toHaveValue("2025");
    if(page==="icd-seasonal") expect(screen.getByLabelText("Mùa đã ghi nhận")).toHaveValue("Mùa khô");
    if(page==="icd-age") {
      expect(screen.getByLabelText("Từ tháng tuổi")).toHaveValue(0);expect(screen.getByLabelText("Đến tháng tuổi")).toHaveValue(12);
      expect(screen.getByRole("checkbox",{name:"Tính cả lượt chưa có tháng tuổi"})).not.toBeChecked();
    }
    if(page==="icd-gender") expect(screen.getByLabelText("Giới tính")).toHaveValue("Nam");
    if(page==="icd-areas") expect(screen.getByLabelText("Tỉnh/thành phố")).toHaveValue("01");
  }
  expect(allStorage()).not.toContain('"codes"');
  expect(sessionStorage.length).toBe(0);
});

it.each(["reload","close and reopen"])("%s starts in unfiltered overview, preserving only the account theme", async () => {
  const calls=backend();localStorage.setItem(accountThemeKey(7),"midnight");
  const app=mount("icd-monthly");await selectIcdCodes(["G01*","A17.0†"]);
  await pickManualPeriod("Từ kỳ", "2025-01");
  await screen.findByTestId("icd-total");app.unmount();calls.mockClear();
  render(<ManagementApplication />);
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("10");
  expect(screen.queryByRole("list",{name:"Mã bệnh đã chọn"})).toBeNull();
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  expect(document.querySelector(".mc-workspace")).toHaveAttribute("data-admin-theme","midnight");
  const reads=calls.mock.calls.filter(([url])=>String(url).includes("/diseases/monthly?"));
  expect(reads).toHaveLength(2); // Fresh statistics plus independent unfiltered source-period coverage.
  for (const [url] of reads) {
    expect(String(url)).not.toContain("codes=");
    expect(String(url)).not.toContain("from_period=");
  }
});

it("removes only this account's legacy Analytics keys and ignores legacy URL filters before the first request", async () => {
  const unrelated={version:1,values:{kind:"annual",top:20}};
  localStorage.setItem(screenStorageKey(7,"reports"),JSON.stringify(unrelated));
  localStorage.setItem(screenStorageKey(7,"seasonal"),JSON.stringify({version:1,values:{season:"Mùa khô"}}));
  localStorage.setItem(accountThemeKey(7),"aurora");
  const legacy={version:1,values:{selection:{...emptySelection,codes:["G01*","A17.0†"],from:"2025-01"},"icd-search":"G01*",page:2}};
  for (const [page] of pages) localStorage.setItem(screenStorageKey(7,page),JSON.stringify(legacy));
  localStorage.setItem(screenStorageKey(8,"icd-age"),JSON.stringify(legacy));
  const calls=backend();mount("icd-age&icd=G01*&icd=A17.0%E2%80%A0&icd_from=2025-01&keep=yes");
  await screen.findByTestId("icd-total");
  for(const [page] of pages){
    expect(localStorage.getItem(screenStorageKey(7,page))).toBeNull();
  }
  expect(localStorage.getItem(screenStorageKey(7,"seasonal"))).toBeNull();
  expect(JSON.parse(localStorage.getItem(screenStorageKey(7,"reports"))!)).toEqual(unrelated);
  expect(JSON.parse(localStorage.getItem(screenStorageKey(8,"icd-age"))!)).toEqual(legacy);
  expect(localStorage.getItem(accountThemeKey(7))).toBe("aurora");
  expect(location.search).not.toMatch(/(?:\?|&)icd=/);expect(location.search).toContain("keep=yes");
  const reads=calls.mock.calls.filter(([url])=>String(url).includes("/diseases/age?"));
  expect(reads).toHaveLength(1);expect(String(reads[0][0])).not.toContain("codes=");
  expect(String(reads[0][0])).not.toContain("from_period=");
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  expect(screen.queryByRole("list",{name:"Mã bệnh đã chọn"})).toBeNull();
});

it("logout and a new login for the same account clear all temporary ICDs", async () => {
  backend((url,request)=>request.method==="POST" && url.pathname==="/api/auth/login" ? response({access_token:"new-test-session"})
    : request.method==="POST" && /\/api\/auth\/sessions\/\d+\/revoke$/.test(url.pathname) ? response({ok:true}) : undefined);
  mount("icd-seasonal");await selectIcdCodes(["G01*"]);
  await pickManualPeriod("Từ kỳ", "2025-01");
  await go("Bệnh cụ thể theo độ tuổi");await selectIcdCodes(["A17.0†"]);
  fireEvent.change(screen.getByLabelText("Đến tháng tuổi"),{target:{value:"12"}});
  fireEvent.click(document.querySelector(".mc-account-menu summary")!);
  fireEvent.click(screen.getByRole("button",{name:"Đăng xuất"}));
  fireEvent.change(await screen.findByLabelText("Tên đăng nhập"),{target:{value:"qa-operator"}});
  fireEvent.change(screen.getByLabelText("Mật khẩu"),{target:{value:"isolated-test-password"}});
  fireEvent.click(screen.getByRole("button",{name:"Đăng nhập"}));
  await screen.findByTestId("icd-total");expect(screen.queryByRole("list",{name:"Mã bệnh đã chọn"})).toBeNull();
  expect(screen.getByLabelText("Đến tháng tuổi")).toHaveValue(null);
  await go("Bệnh cụ thể theo mùa");
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  expect(screen.queryByRole("list",{name:"Mã bệnh đã chọn"})).toBeNull();
  expect(screen.getByLabelText("Số bệnh hiển thị")).toHaveValue("5");
  expect(screen.getByLabelText("Số bệnh hiển thị")).toBeEnabled();
});

it("a replacement login session for the same user cannot retain the previous session's choices", async () => {
  backend();mount("icd-seasonal");await selectIcdCodes(["G01*"]);
  await act(async()=>{
    localStorage.setItem("sd_token","replacement-test-session");
    window.dispatchEvent(new StorageEvent("storage",{key:"sd_token"}));
  });
  await waitFor(()=>expect(screen.queryByRole("list",{name:"Mã bệnh đã chọn"})).toBeNull());
  await waitFor(() => expect(screen.getByLabelText("Số bệnh hiển thị")).toBeEnabled());
  expect(screen.getByLabelText("Số bệnh hiển thị")).toHaveValue("5");
});

it("clear filters clears only the current screen's RAM list", async () => {
  backend();mount("icd-seasonal");await selectIcdCodes(["G01*"]);
  await go("Bệnh cụ thể theo độ tuổi");await selectIcdCodes(["A17.0†"]);
  fireEvent.click(screen.getByRole("button",{name:"Đặt lại mặc định"}));
  await waitFor(() => expect(screen.getByLabelText("Số bệnh hiển thị")).toBeEnabled());
  expect(screen.getByLabelText("Số bệnh hiển thị")).toHaveValue("5");
  await go("Bệnh cụ thể theo mùa");
  expect(screen.getByRole("list",{name:"Mã bệnh đã chọn"})).toHaveTextContent("G01*");
  await go("Bệnh cụ thể theo độ tuổi");
  expect(screen.queryByRole("list",{name:"Mã bệnh đã chọn"})).toBeNull();
});
