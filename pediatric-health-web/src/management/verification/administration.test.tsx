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
const confirm = () =>
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Xác nhận",
    }),
  );
it.each([
  ["Đổi vai trò", "/role", "PATCH", { role: "admin" }],
  ["Khóa tài khoản", "/active", "PATCH", { is_active: false }],
  [
    "Đặt lại mật khẩu",
    "/reset-password",
    "POST",
    { password: "test-reset-secret" },
  ],
  ["Xóa tài khoản", "", "DELETE", undefined],
] as const)(
  "directory action %s keeps the exact Backend contract",
  async (label, suffix, method, body) => {
    const target = {
      ...operator,
      id: 8,
      username: "test-target",
      full_name: "Target staff",
      role: "staff",
      permissions: ["feature.dashboard"],
    };
    const requests = backend((url, request) => {
      if (url.pathname === "/api/admin/users") return response([target]);
      if (
        url.pathname === "/api/admin/users/8" + suffix &&
        request.method === method
      )
        return response(target);
    });
    mount("users");
    const table = await screen.findByRole("table", {
      name: "Danh sách tài khoản",
    });
    fireEvent.click(within(within(table).getByText("test-target").closest("tr")!).getByRole("button", { name: label }));
    if (suffix === "/role") {
      await waitFor(() =>
        expect(screen.getByLabelText("Vai trò tài khoản")).toBeEnabled(),
      );
      change("Vai trò tài khoản", "admin");
    }
    if (suffix === "/reset-password")
      change("Mật khẩu mới", "test-reset-secret");
    expect(
      requests.mock.calls.some(
        ([, request]) => request.method === method,
      ),
    ).toBe(false);
    confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const sent = requests.mock.calls.find(
      ([url, request]) =>
        String(url) === "/api/admin/users/8" + suffix &&
        request.method === method,
    )![1];
    expect(
      sent.body === undefined ? undefined : JSON.parse(String(sent.body)),
    ).toEqual(body);
    expect(screen.getByRole("status")).toHaveTextContent("Đã lưu thay đổi");
  },
);
it("create preserves input names and values when switching VI/EN with the dialog open", async () => {
  const requests = backend((url, request) =>
    url.pathname === "/api/admin/users" && request.method === "POST"
      ? response({ ...operator, id: 8 }, 201)
      : undefined,
  );
  mount("users");
  const button = await screen.findByRole("button", { name: "Tạo tài khoản" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  change("Tên đăng nhập", "  qa-created  ");
  change("Họ tên", "Full name");
  change("Vị trí công tác", "Research");
  change("Mật khẩu mới", "test-create-secret");
  change("Ngôn ngữ", "en");
  expect(screen.getByLabelText("Username")).toHaveValue("  qa-created  ");
  expect(screen.getByLabelText("New password")).toHaveValue(
    "test-create-secret",
  );
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm" }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const body = JSON.parse(
    String(
      requests.mock.calls.find(([, request]) => request.method === "POST")![1]
        .body,
    ),
  );
  expect(body).toEqual({
    username: "qa-created",
    password: "test-create-secret",
    full_name: "Full name",
    role: "staff",
    position: "Research",
    permissions: ["feature.dashboard"],
  });
});
it("malformed partial permission definitions fail closed", async () => {
  const requests = backend((url) =>
    url.pathname === "/api/admin/permissions"
      ? response({ permissions: [{}], default_staff_permissions: [] })
      : undefined,
  );
  mount("users");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Danh mục vai trò và quyền chưa sẵn sàng",
  );
  expect(screen.getByRole("button", { name: "Tạo tài khoản" })).toBeDisabled();
  expect(
    requests.mock.calls.every(([, request]) => request.method === "GET"),
  ).toBe(true);
});
it("profile updates use their actual fields and revalidate the returned display identity", async () => {
  let name = operator.full_name;
  const requests = backend((url, request) => {
    if (url.pathname === "/api/auth/me")
      return response({ ...operator, full_name: name });
    if (url.pathname === "/api/auth/profile" && request.method === "PATCH") {
      name = JSON.parse(String(request.body)).full_name;
      return response({ ...operator, full_name: name });
    }
  });
  mount("account");
  await screen.findByLabelText("Họ tên");
  change("Họ tên", "Updated profile");
  change("Vị trí công tác", "Clinic");
  fireEvent.click(screen.getByRole("button", { name: "Lưu thông tin" }));
  confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    screen.getByText("Updated profile", { selector: "strong" }),
  ).toBeVisible();
  expect(
    JSON.parse(
      String(
        requests.mock.calls.find(
          ([, request]) => request.method === "PATCH",
        )![1].body,
      ),
    ),
  ).toEqual({
    full_name: "Updated profile",
    birth_date: null,
    gender: null,
    position: "Clinic",
  });
});
it("change password uses current/new fields, clears secrets and never persists them", async () => {
  const requests = backend((url) =>
    url.pathname === "/api/auth/change-password"
      ? response({ message: "Changed" })
      : undefined,
  );
  mount("account");
  await screen.findByLabelText("Mật khẩu hiện tại");
  change("Mật khẩu hiện tại", "test-current");
  change("Mật khẩu mới", "test-new-password");
  change("Xác nhận mật khẩu", "test-new-password");
  fireEvent.click(screen.getByRole("button", { name: "Đổi mật khẩu" }));
  confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    JSON.parse(
      String(
        requests.mock.calls.find(([, request]) => request.method === "POST")![1]
          .body,
      ),
    ),
  ).toEqual({
    current_password: "test-current",
    new_password: "test-new-password",
  });
  expect(screen.getByLabelText("Mật khẩu mới")).toHaveValue("");
  expect(JSON.stringify(localStorage)).not.toContain("test-new-password");
});
it("revoke-others is confirmed and never revokes the current session endpoint", async () => {
  const requests = backend((url) =>
    url.pathname === "/api/auth/sessions/revoke-others"
      ? response({ message: "Revoked" })
      : undefined,
  );
  mount("account");
  fireEvent.click(
    await screen.findByRole("button", { name: "Thu hồi các phiên khác" }),
  );
  expect(
    requests.mock.calls.some(([, request]) => request.method === "POST"),
  ).toBe(false);
  confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    requests.mock.calls
      .filter(([, request]) => request.method === "POST")
      .map(([url]) => String(url)),
  ).toEqual(["/api/auth/sessions/revoke-others"]);
});
it("active discovery reports its exact reason without a false queue success", async () => {
  backend((url) =>
    url.pathname === "/api/medical-knowledge/reference-topics/9/search"
      ? response({ queued: false, reason: "ACTIVE_JOB" }, 202)
      : undefined,
  );
  mount("medical-knowledge");
  fireEvent.click(await screen.findByRole("button", { name: "Tài liệu" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Tìm nguồn ngay" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Chủ đề này đang được tìm nguồn.",
  );
});
it("an unmapped region never substitutes stale national data", async () => {
  const requests = backend();
  mount("areas");
  await screen.findByLabelText("Miền");
  await openChartData("Lượt bệnh viện theo địa phương");
  await screen.findByRole("table", { name: "Regional records" });
  const count = requests.mock.calls.length;
  change("Miền", "north");
  expect(await screen.findByText(/Phạm vi này chưa có tỉnh/)).toBeVisible();
  expect(screen.queryByRole("table", { name: "Regional records" })).toBeNull();
  expect(
    requests.mock.calls
      .slice(count)
      .some(([url]) => String(url).startsWith("/api/areas/case-summary")),
  ).toBe(false);
});
