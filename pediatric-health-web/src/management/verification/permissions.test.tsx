import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { destinations } from "../application/destinations";
import { backend, mount, operator, prepareDom, response } from "./backendScenario";

const functions = destinations.filter((page) => page[4] === 3);
const staff = { ...operator, id: 8, username: "staff-qa", role: "staff" as const, permissions: [] as string[] };

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each(functions)("only the independently granted page is visible for Staff (%s)", async (id, viName, _en, code) => {
  const denied = functions.find((page) => page[0] !== id)!;
  backend((url) => url.pathname === "/api/auth/me" ? response({ ...staff, permissions: [code] }) : undefined);
  mount(denied[0]);
  expect(await screen.findByRole("link", { name: viName })).toBeVisible();
  expect(await screen.findByText("Tài khoản chưa được cấp quyền truy cập trang này.")).toBeVisible();
  for (const page of functions.filter((entry) => entry[0] !== id)) {
    expect(screen.queryByRole("link", { name: page[1] })).toBeNull();
  }
  expect(screen.queryByRole("link", { name: "Phân quyền" })).toBeNull();
});

it.each(["vi", "en"] as const)("lists Staff permissions in sidebar order and localizes their names (%s)", async (locale) => {
  const vi = locale === "vi";
  backend((url) => {
    if (url.pathname === "/api/admin/users") return response([staff]);
    if (url.pathname === "/api/admin/permissions") return response({
      permissions: [
        { code: "admin.assign_permissions", label: "SYSTEM_ASSIGN", group: "Quản trị" },
        ...functions.map(([, title,, code]) => ({ code, label: title, group: "Mô hình & kiến thức" })).reverse(),
      ],
      default_staff_permissions: [],
    });
  });
  mount("users", locale);
  const table = await screen.findByRole("table", { name: vi ? "Danh sách tài khoản" : "Account directory" });
  expect(within(table).getByText(vi ? "Nhân viên" : "Staff")).toBeVisible();
  expect(within(table).getByText(vi ? "Đang hoạt động" : "Active")).toBeVisible();
  fireEvent.click(within(table).getByRole("button", { name: vi ? "Phân quyền" : "Permissions" }));
  const dialog = screen.getByRole("dialog", { name: vi ? "Phân quyền – staff-qa" : "Permissions – staff-qa" });
  const group = await within(dialog).findByRole("group", { name: vi ? "Mô hình & kiến thức" : "Models & knowledge" });
  expect(within(dialog).getAllByRole("checkbox")).toHaveLength(5);
  functions.forEach((entry, i) => {
    expect(within(group).getAllByRole("checkbox")[i]).toHaveAccessibleName(entry[vi ? 1 : 2]);
  });
  expect(dialog).not.toHaveTextContent(/feature\.|admin\.|SYSTEM_ASSIGN/);
});

