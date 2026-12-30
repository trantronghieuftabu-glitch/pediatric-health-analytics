import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SearchableMultiSelect } from "../interface/SearchableMultiSelect";
import { backend, mount, prepareDom, response } from "./backendScenario";

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function Example() {
  const [selected, setSelected] = useState(["79"]);
  return <div className="mc-app">
    <SearchableMultiSelect label="Địa phương" searchLabel="Tìm địa phương" placeholder="Chọn địa phương"
      options={[{ value: "79", label: "Thành phố Hồ Chí Minh" }, { value: "01", label: "Hà Nội" }]}
      value={selected} onToggle={(value, checked) => setSelected(checked ? [...selected, value] : selected.filter((item) => item !== value))} />
    <button type="button">Ngoài dropdown</button>
  </div>;
}

it("the closed dropdown is compact; accent-insensitive search never clears hidden selections", () => {
  render(<Example />);
  const trigger = screen.getByRole("button", { name: /Địa phương Thành phố/ });
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Địa phương" });
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "ha noi" } });
  expect(within(dialog).queryByRole("checkbox", { name: "Thành phố Hồ Chí Minh" })).toBeNull();
  fireEvent.click(within(dialog).getByRole("checkbox", { name: "Hà Nội" }));
  expect(trigger).toHaveTextContent("Đã chọn 2 mục");
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "khong ton tai" } });
  expect(within(dialog).getByRole("status")).toHaveTextContent("Không tìm thấy kết quả");
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "" } });
  expect(within(dialog).getAllByRole("checkbox").every((node) => (node as HTMLInputElement).checked)).toBe(true);
  fireEvent.click(within(dialog).getByRole("button", { name: "Xong" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger).toHaveFocus();
});

it("keyboard opening, option navigation, Escape and Tab dismiss without losing values", () => {
  render(<Example />);
  const trigger = screen.getByRole("button", { name: /Địa phương Thành phố/ });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("textbox")).toHaveFocus();
  fireEvent.keyDown(within(dialog).getByRole("textbox"), { key: "ArrowDown" });
  expect(within(dialog).getAllByRole("checkbox")[0]).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(within(dialog).getByRole("checkbox", { name: "Hà Nội" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(trigger);
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Tab" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger).toHaveTextContent("Thành phố Hồ Chí Minh");
});

it("outside clicks close the menu and preserve selection", () => {
  render(<Example />);
  const trigger = screen.getByRole("button", { name: /Địa phương Thành phố/ });
  fireEvent.click(trigger);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Ngoài dropdown" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(trigger);
  expect(screen.getByRole("checkbox", { name: "Thành phố Hồ Chí Minh" })).toBeChecked();
});

it("page scrolling repositions the popup and dismisses it when its field leaves the viewport", () => {
  render(<Example />);
  const trigger = screen.getByRole("button", { name: /Địa phương Thành phố/ });
  const rect = vi.spyOn(trigger, "getBoundingClientRect");
  rect.mockReturnValue({ x: 20, y: 100, top: 100, left: 20, right: 340, bottom: 140, width: 320, height: 40, toJSON: () => ({}) });
  fireEvent.click(trigger);
  fireEvent.scroll(window);
  expect(screen.getByRole("dialog").style.top).toBe("148px");
  rect.mockReturnValue({ x: 20, y: -100, top: -100, left: 20, right: 340, bottom: -60, width: 320, height: 40, toJSON: () => ({}) });
  fireEvent.scroll(window);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger).toHaveTextContent("Thành phố Hồ Chí Minh");
});

it("the menu fits a 390px viewport and opens upward near the bottom edge", () => {
  const width = window.innerWidth, height = window.innerHeight;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 720 });
  try {
    render(<Example />);
    const trigger = screen.getByRole("button", { name: /Địa phương Thành phố/ });
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({ x: 280, y: 650, top: 650, left: 280, right: 380, bottom: 690, width: 100, height: 40, toJSON: () => ({}) });
    fireEvent.click(trigger);
    const menu = screen.getByRole("dialog");
    expect(menu.style.width).toBe("320px");
    expect(menu.style.left).toBe("58px");
    expect(parseFloat(menu.style.left) + parseFloat(menu.style.width)).toBeLessThanOrEqual(378);
    expect(menu.style.bottom).toBe("78px");
    expect(menu.style.maxHeight).toBe("320px");
  } finally {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  }
});

it("Trend preserves default selection, searches the full catalogue and sends canonical names", async () => {
  const names = ["Nhóm một", "Nhóm hai", "Nhóm ba", "Nhóm bốn", "Nhóm năm", "Nhóm sáu - Sixth group"];
  const requests = backend((url) => {
    if (url.pathname === "/api/dashboard/disease-groups") return response(names.map(disease_group => ({ disease_group })));
    if (url.pathname === "/api/dashboard/disease-trend" && !url.searchParams.has("disease_group"))
      return response(names.slice(0, Number(url.searchParams.get("limit"))).map(disease_group => ({ disease_group, period: "2025-04", case_count: 1 })));
    return undefined;
  });
  mount("disease-trend-analysis");
  const trigger = await screen.findByRole("button", { name: "Nhóm bệnh Đã chọn 5 mục" });
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.change(screen.getByRole("textbox", { name: "Tìm nhóm bệnh" }), { target: { value: "nhom sau" } });
  fireEvent.click(screen.getByRole("checkbox", { name: names[5] }));
  await waitFor(() => expect(requests.mock.calls.some(([resource]) => {
    const url = new URL(String(resource), "http://localhost");
    return url.pathname === "/api/dashboard/disease-trend" && url.searchParams.get("disease_group") === names[5];
  })).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: "Xong" }));
  expect(trigger).toHaveTextContent("Đã chọn 6 mục");
  fireEvent.click(screen.getByRole("button", { name: "Bỏ chọn tất cả" }));
  expect(screen.getByText("Chọn ít nhất một nhóm bệnh để xem xu hướng.")).toBeVisible();
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it("the gender filter finds bilingual names and applies or clears the canonical API value", async () => {
  const disease = "Các bệnh viêm phổi - Pneumonia";
  const requests = backend(url => url.pathname === "/api/dashboard/disease-groups"
    ? response([{ disease_group: disease }]) : undefined);
  mount("gender-analysis");
  fireEvent.click(await screen.findByRole("tab", { name: "Giới tính theo nhóm bệnh" }));
  const trigger = await screen.findByRole("button", { name: "Nhóm bệnh Tất cả" });
  fireEvent.click(trigger);
  const search = screen.getByRole("textbox", { name: "Tìm nhóm bệnh" });
  for (const value of ["VIÊM PHỔI", "viem phoi", "PNEUMONIA"]) {
    fireEvent.change(search, { target: { value } });
    expect(screen.getByRole("option", { name: disease })).toBeVisible();
  }
  fireEvent.keyDown(search, { key: "Enter" });
  expect(trigger).toHaveTextContent(disease);
  expect(trigger).toHaveFocus();
  await waitFor(() => expect(requests.mock.calls.some(([resource]) => {
    const url = new URL(String(resource), "http://localhost");
    return url.pathname === "/api/dashboard/disease-by-gender" && url.searchParams.get("disease_group") === disease;
  })).toBe(true));
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("option", { name: "Tất cả" }));
  expect(trigger).toHaveTextContent("Tất cả");
});

it("Area keeps national and province scopes exclusive, and resets district/ward on province changes", async () => {
  const requests = backend((url) => url.pathname === "/api/areas/provinces" ? response([{ code: "79", name: "Thành phố Hồ Chí Minh" }, { code: "01", name: "Hà Nội" }]) : undefined);
  mount("areas");
  const trigger = await screen.findByRole("button", { name: "Tỉnh/thành phố Toàn bộ dữ liệu" });
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("checkbox", { name: "Thành phố Hồ Chí Minh" }));
  expect(screen.getByRole("checkbox", { name: "Toàn bộ dữ liệu" })).not.toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Xong" }));
  fireEvent.change(screen.getByLabelText("Cấp tổng hợp"), { target: { value: "ward" } });
  fireEvent.change(screen.getByLabelText("Mã huyện (nếu có)"), { target: { value: "D1" } });
  fireEvent.change(screen.getByLabelText("Mã xã (nếu có)"), { target: { value: "W1" } });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("checkbox", { name: "Hà Nội" }));
  expect(screen.getByLabelText("Mã huyện (nếu có)")).toHaveValue("");
  expect(screen.getByLabelText("Mã xã (nếu có)")).toHaveValue("");
  await waitFor(() => expect(requests.mock.calls.some(([resource]) => {
    const url = new URL(String(resource), "http://localhost");
    return url.pathname === "/api/areas/case-summary" && url.searchParams.get("province_code") === "01" && !url.searchParams.has("ward_code");
  })).toBe(true));
  fireEvent.click(screen.getByRole("checkbox", { name: "Toàn bộ dữ liệu" }));
  expect(screen.getByRole("checkbox", { name: "Hà Nội" })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Thành phố Hồ Chí Minh" })).not.toBeChecked();
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it("an unmapped region never substitutes national data or imports anything", async () => {
  const requests = backend((url) => url.pathname === "/api/areas/province-regions" ? response([]) : undefined);
  mount("areas");
  await screen.findByRole("button", { name: "Tỉnh/thành phố Toàn bộ dữ liệu" });
  const start = requests.mock.calls.length;
  fireEvent.change(screen.getByLabelText("Miền"), { target: { value: "north" } });
  expect(screen.getByText("Phạm vi này chưa có tỉnh được ánh xạ; không thay bằng dữ liệu toàn quốc.")).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Tỉnh\/thành phố/ })).toBeNull();
  await waitFor(() => expect(requests.mock.calls.slice(start).some(([resource]) => String(resource).startsWith("/api/areas/case-summary"))).toBe(false));
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});
