import { openChartData } from "./chartDetailsScenario";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
  backend,
  mount,
  prepareDom,
  operator,
  response,
} from "./backendScenario";
beforeEach(prepareDom);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const change = (label: string, value: string) =>
  fireEvent.change(
    screen.getByLabelText(label, { selector: "input,select,textarea" }),
    { target: { value } },
  );
it("switching Area aggregation to Province removes hidden district and ward filters", async () => {
  const requests = backend();
  mount("areas");
  await screen.findByLabelText("Cấp tổng hợp");
  change("Cấp tổng hợp", "ward");
  change("Mã huyện (nếu có)", "D1");
  change("Mã xã (nếu có)", "W1");
  await waitFor(() =>
    expect(
      requests.mock.calls.some(
        ([resource]) =>
          new URL(String(resource), "http://localhost").searchParams.get(
            "ward_code",
          ) === "W1",
      ),
    ).toBe(true),
  );
  const start = requests.mock.calls.length;
  // Revalidate the restored Province query after its fresh-cache window.
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_001);
  change("Cấp tổng hợp", "province");
  await waitFor(() => {
    const current = requests.mock.calls
      .slice(start)
      .filter(([resource]) =>
        String(resource).startsWith("/api/areas/case-summary"),
      );
    expect(current.length).toBeGreaterThan(0);
    for (const [resource] of current) {
      const url = new URL(String(resource), "http://localhost");
      expect(url.searchParams.has("district_code")).toBe(false);
      expect(url.searchParams.has("ward_code")).toBe(false);
    }
  });
  expect(screen.queryByLabelText("Mã xã (nếu có)")).toBeNull();
  expect(screen.queryByLabelText("Mã huyện (nếu có)")).toBeNull();
});
it("aggregate reports cannot be blanked by an unsupported stale disease filter", async () => {
  backend();
  mount("reports");
  await openChartData("Bảng báo cáo");
  await screen.findByRole("table", { name: "Bảng báo cáo" });
  expect(screen.queryByLabelText("Lọc nhóm bệnh")).toBeNull();
  change("Loại báo cáo", "groups");
  await waitFor(() =>
    expect(screen.getByLabelText("Lọc nhóm bệnh")).toBeEnabled(),
  );
  change("Lọc nhóm bệnh", "Nhóm kiểm thử A");
  await openChartData("Bảng báo cáo");
  await screen.findByRole("table", { name: "Bảng báo cáo" });
  change("Loại báo cáo", "annual");
  expect(screen.queryByLabelText("Lọc nhóm bệnh")).toBeNull();
  await openChartData("Bảng báo cáo");
  const table = await screen.findByRole("table", { name: "Bảng báo cáo" });
  expect(within(table).getByText("2025")).toBeVisible();
});
it("removing the current operators own grants refreshes menu and action authorization", async () => {
  let current = {
    ...operator,
    permissions: [
      "admin.assign_permissions",
      "admin.weather_ai_parent_eligibility",
      "admin.create_user",
    ],
  };
  const requests = backend((url, request) => {
    if (url.pathname === "/api/auth/me") return response(current);
    if (url.pathname === "/api/admin/users") return response([current]);
    if (url.pathname === "/api/admin/permissions")
      return response({
        permissions: [
          {
            code: "admin.assign_permissions",
            label: "Assign grant",
            group: "Admin",
          },
          {
            code: "admin.weather_ai_parent_eligibility",
            label: "Eligibility grant",
            group: "Admin",
          },
          { code: "admin.create_user", label: "Create grant", group: "Admin" },
        ],
        default_staff_permissions: [],
      });
    if (
      url.pathname === "/api/admin/users/7/permissions" &&
      request.method === "PATCH"
    ) {
      current = {
        ...current,
        permissions: JSON.parse(String(request.body)).permissions,
      };
      return response(current);
    }
  });
  mount("users");
  expect(
    await screen.findByRole("link", { name: "Nhóm bệnh cho phụ huynh" }),
  ).toBeVisible();
  const table = await screen.findByRole("table", { name: "Danh sách tài khoản" });
  fireEvent.click(within(table).getByRole("button", { name: "Phân quyền" }));
  const dialog = screen.getByRole("dialog");
  fireEvent.click(await within(dialog).findByLabelText(/Đổi vai trò và phân quyền/));
  fireEvent.click(within(dialog).getByLabelText(/Quản lý nhóm bệnh và tài liệu cho phụ huynh/));
  fireEvent.click(within(dialog).getByRole("button", { name: "Xác nhận" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("link", { name: "Nhóm bệnh cho phụ huynh" }),
    ).toBeNull(),
  );
  const refreshed = await screen.findByRole("table", {
    name: "Danh sách tài khoản",
  });
  expect(
    within(refreshed).queryByRole("button", { name: "Phân quyền" }),
  ).toBeNull();
  expect(
    requests.mock.calls.filter(([url]) => String(url) === "/api/auth/me")
      .length,
  ).toBeGreaterThanOrEqual(2);
});
it("HTML export creates a nonempty valid file with the real selected report contents", async () => {
  let exported: Blob | undefined;
  const revokeDownload = vi.fn();
  const OriginalURL = URL;
  vi.stubGlobal(
    "URL",
    class extends OriginalURL {
      static createObjectURL(blob: Blob) {
        exported = blob;
        return "blob:isolated-report";
      }
      static revokeObjectURL = revokeDownload;
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  backend();
  mount("reports");
  await openChartData("Bảng báo cáo");
  await screen.findByRole("table", { name: "Bảng báo cáo" });
  fireEvent.change(screen.getByLabelText("Định dạng báo cáo"), { target: { value: "html" } });
  fireEvent.click(screen.getByRole("button", { name: "Xuất bản in HTML" }));
  expect(exported).toBeInstanceOf(Blob);
  expect(exported!.size).toBeGreaterThan(100);
  expect(exported!.type).toBe("text/html;charset=utf-8");
  const content = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsText(exported!);
  });
  expect(content).toContain("<!doctype html>");
  expect(content).toContain('charset="utf-8"');
  expect(content).toContain("2025");
  expect(content).toContain("<table>");
  await waitFor(() =>
    expect(revokeDownload).toHaveBeenCalledWith("blob:isolated-report"),
  );
});
