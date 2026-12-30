import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import ManagementApplication from "../application/ManagementApplication";
import { destinations, fromLocation } from "../application/destinations";
import { gateway } from "../network/client";
import {
  backend,
  mount,
  operator,
  prepareDom,
  response,
} from "./backendScenario";
beforeEach(prepareDom);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  gateway.identify(null);
});
it.each(destinations)(
  "opens %s using real Backend routes and performs no mutation",
  async (id, viName) => {
    const requests = backend();
    mount(id);
    expect(
      await screen.findByRole("heading", { level: 1, name: viName }),
    ).toBeVisible();
    await waitFor(
      () => expect(screen.queryByText("Đang mở trang…")).toBeNull(),
      { timeout: 5000 },
    );
    await waitFor(() =>
      expect(screen.queryAllByText("Đang tải dữ liệu…")).toHaveLength(0),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      requests.mock.calls.every(([, request]) => request.method === "GET"),
    ).toBe(true);
  },
);
it.each(destinations)("opens %s in English", async (id, _viName, enName) => {
  backend();
  mount(id, "en");
  expect(
    await screen.findByRole("heading", { level: 1, name: enName }),
  ).toBeVisible();
});
it.each(destinations.filter((page) => page[3] !== ""))(
  "blocks ungranted Staff before %s API calls",
  async (id) => {
    const requests = backend((url) =>
      url.pathname === "/api/auth/me"
        ? response({ ...operator, role: "staff", permissions: [] })
        : undefined,
    );
    mount(id);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "chưa được cấp quyền",
    );
    await waitFor(() => {
      expect(requests.mock.calls.map(([url]) => new URL(String(url), "http://localhost").pathname).sort())
        .toEqual(["/api/auth/me", "/api/notifications/unread-count"]);
    });
  },
);
it("sidebar retains both Analytics groups, adds the disease library and keeps header utilities", async () => {
  backend();
  mount();
  const nav = await screen.findByRole("navigation", {
    name: "Chức năng quản trị",
  });
  expect(within(nav).getAllByRole("link")).toHaveLength(21);
  expect(within(nav).getByRole("link", { name: "Tài liệu tham khảo theo nhóm bệnh" })).toBeVisible();
  expect(within(nav).getByRole("heading", { name: "Phân tích nhóm bệnh" })).toBeVisible();
  expect(within(nav).getByRole("heading", { name: "Phân tích bệnh cụ thể" })).toBeVisible();
  expect(nav).not.toHaveTextContent("Tiện ích");
  expect(nav).not.toHaveTextContent("Preview");
  fireEvent.click(screen.getByText("QA Operator"));
  expect(screen.getByRole("link", { name: "Cài đặt" })).toHaveAttribute(
    "href",
    "/?section=settings",
  );
  expect(screen.getByRole("link", { name: "Phân quyền" })).toHaveAttribute(
    "href",
    "/?section=settings&settingsTab=users",
  );
});
it("compact sidebar and mobile menu retain accessible destinations", async () => {
  backend();
  mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Thu gọn điều hướng" }),
  );
  expect(screen.getByRole("link", { name: "Khu vực" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Mở menu" }));
  const dialog = screen.getByRole("dialog", { name: "Menu quản trị" });
  expect(dialog).toHaveAttribute("open");
  expect(document.body.style.overflow).toBe("hidden");
  fireEvent.click(within(dialog).getByRole("button", { name: "Đóng menu" }));
  expect(document.body.style.overflow).not.toBe("hidden");
});
it.each(["weather-count-preview", "weather-ai-count-preview", "count-preview"])(
  "legacy %s resolves to Count only",
  async (alias) => {
    const requests = backend();
    mount(alias);
    expect(
      await screen.findByRole("heading", { level: 1, name: "AI thời tiết" }),
    ).toBeVisible();
    await screen.findByRole("form", { name: "AI thời tiết" });
    expect(fromLocation()).toBe("weather-risk");
    expect(
      requests.mock.calls.some(([url]) =>
        String(url).includes("/api/weather-ai/options"),
      ),
    ).toBe(false);
  },
);
it("login uses OAuth form and validates identity before storing the credential", async () => {
  const requests = backend((url) =>
    url.pathname === "/api/auth/login"
      ? response({ access_token: "test-login" })
      : undefined,
  );
  render(<ManagementApplication />);
  fireEvent.change(await screen.findByLabelText("Tên đăng nhập"), {
    target: { value: "  qa-name  " },
  });
  fireEvent.change(screen.getByLabelText("Mật khẩu"), {
    target: { value: "  qa-password  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Hiện mật khẩu" }));
  expect(screen.getByLabelText("Mật khẩu")).toHaveAttribute("type", "text");
  fireEvent.submit(screen.getByRole("form", { name: "Đăng nhập hệ thống" }));
  await screen.findByRole("heading", { level: 1, name: "Tổng quan" });
  const sent = requests.mock.calls.find(
    ([url]) => String(url) === "/api/auth/login",
  )![1];
  expect(sent.body).toBeInstanceOf(URLSearchParams);
  expect((sent.body as URLSearchParams).get("username")).toBe("qa-name");
  expect((sent.body as URLSearchParams).get("password")).toBe(
    "  qa-password  ",
  );
  expect((sent.headers as Headers).get("Authorization")).toBeNull();
  expect(localStorage.getItem("sd_token")).toBe("test-login");
  expect(JSON.stringify(localStorage)).not.toContain("qa-password");
});
it.each([401, 403])("login failure %s never exposes Admin", async (status) => {
  backend((url) =>
    url.pathname === "/api/auth/login"
      ? response({ detail: "Denied" }, status)
      : undefined,
  );
  render(<ManagementApplication />);
  fireEvent.change(await screen.findByLabelText("Tên đăng nhập"), {
    target: { value: "qa" },
  });
  fireEvent.change(screen.getByLabelText("Mật khẩu"), {
    target: { value: "test-only" },
  });
  fireEvent.submit(screen.getByRole("form", { name: "Đăng nhập hệ thống" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Denied");
  expect(localStorage.getItem("sd_token")).toBeNull();
  expect(screen.queryByRole("navigation")).toBeNull();
});
it("logout removes local access and revokes only the current Backend session", async () => {
  const requests = backend((url) =>
    url.pathname === "/api/auth/sessions/31/revoke"
      ? response({ message: "Revoked" })
      : undefined,
  );
  mount();
  await screen.findByRole("heading", { level: 1, name: "Tổng quan" });
  fireEvent.click(screen.getByText("QA Operator"));
  fireEvent.click(screen.getByRole("button", { name: "Đăng xuất" }));
  await screen.findByRole("heading", { level: 1, name: "Đăng nhập" });
  await waitFor(() =>
    expect(
      requests.mock.calls.filter(([, request]) => request.method === "POST"),
    ).toHaveLength(1),
  );
  expect(localStorage.getItem("sd_token")).toBeNull();
  expect(
    String(
      requests.mock.calls.find(([, request]) => request.method === "POST")![0],
    ),
  ).toBe("/api/auth/sessions/31/revoke");
});
it("changing account in another tab removes old forms before accepting the next identity", async () => {
  let complete!: (value: Response) => void;
  backend((url, request) =>
    url.pathname === "/api/auth/me" &&
    (request.headers as Headers).get("Authorization") ===
      "Bearer second-account"
      ? new Promise<Response>((resolve) => {
          complete = resolve;
        })
      : undefined,
  );
  mount("account");
  expect(await screen.findByLabelText("Họ tên")).toHaveValue("QA Operator");
  act(() => {
    localStorage.setItem("sd_token", "second-account");
    window.dispatchEvent(new StorageEvent("storage", { key: "sd_token" }));
  });
  expect(screen.queryByLabelText("Họ tên")).toBeNull();
  await act(async () =>
    complete(response({ ...operator, id: 8, full_name: "Second operator" })),
  );
  expect(await screen.findByLabelText("Họ tên")).toHaveValue("Second operator");
});
it("a current authenticated 401 invalidates the protected view", async () => {
  backend((url) =>
    url.pathname === "/api/expired"
      ? response({ detail: "Expired" }, 401)
      : undefined,
  );
  mount("account");
  await screen.findByLabelText("Họ tên");
  await act(async () => {
    await expect(gateway.send("/api/expired")).rejects.toMatchObject({
      status: 401,
    });
  });
  await screen.findByRole("heading", { level: 1, name: "Đăng nhập" });
  expect(screen.queryByLabelText("Họ tên")).toBeNull();
  expect(localStorage.getItem("sd_token")).toBeNull();
});
