import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { refreshActivity, useActivity, activityKey, notificationPreferenceKey, notificationsEnabled, setNotificationsEnabled, useNotificationPreference } from "../personal/activity";
import { notificationApi, presentNotification, type Notification } from "../personal/notificationApi";
import { backend, mount, operator, prepareDom, response } from "./backendScenario";
import { gateway } from "../network/client";

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const notice = (id: number, title = `Notice ${id}`) => ({
  id, type: "import_completed", title, message: "Completed on the server",
  created_at: "2026-11-20T03:00:00+00:00", read_at: null as string | null,
  target_path: "/?section=data-import",
});
it("localizes stored notification formats without changing their identity", () => {
  const forecast = { ...notice(5, "Forecast hoàn tất / Forecast completed"), type: "forecast_completed" };
  expect(presentNotification(forecast, "vi")).toMatchObject({ id: 5, title: "Dự đoán đã hoàn thành" });
  expect(presentNotification(forecast, "en")).toMatchObject({ id: 5, title: "Forecast completed" });
  const permission = { ...notice(6, "Quyền tài khoản đã thay đổi"), type: "permissions_changed",
    message: "Quản trị viên QA đã thay đổi quyền tài khoản của bạn. Được cấp: Dự báo. Đã thu hồi: Báo cáo." };
  expect(presentNotification(permission, "en").message)
    .toBe("Administrator QA changed your account permissions. Granted: Forecast. Revoked: Reports.");
  const imported = { ...notice(7, "Nhập tài liệu tham khảo PubMed thành công"),
    message: "Nhân viên QA đã nhập tài liệu tham khảo PubMed thành công." };
  expect(presentNotification(imported, "en").message).toBe("Staff member QA imported PubMed references.");
});

function inboxServer(initial: Notification[] = [notice(1), notice(2)]) {
  let rows = initial;
  const requests = backend((url, request) => {
    if (url.pathname === "/api/notifications/unread-count") return response({ unread_count: rows.filter(r => !r.read_at).length });
    if (url.pathname === "/api/notifications" && request.method === "DELETE") { const changed = rows.length; rows = []; return response({ changed }); }
    if (url.pathname === "/api/notifications") {
      const offset = Number(url.searchParams.get("offset") ?? 0);
      return response({ items: rows.slice(offset, offset + 25), total: rows.length, offset, limit: 25 });
    }
    if (url.pathname === "/api/notifications/read-all") { rows = rows.map(r => ({ ...r, read_at: r.read_at ?? "2026-11-20T04:00:00Z" })); return response({ changed: rows.length }); }
    const id = url.pathname.match(/^\/api\/notifications\/(\d+)\/read$/)?.[1];
    if (id) { rows = rows.map(r => r.id === Number(id) ? { ...r, read_at: "2026-11-20T04:00:00Z" } : r); return response({ changed: 1 }); }
  });
  return { requests, rows: () => rows };
}
const bell = () => document.querySelector(".mc-bell")!;
async function table() {
  return screen.findByRole("table", { name: "Danh sách thông báo" });
}

it("renders shared imports, personal Forecast and permission changes with the same inbox and badge", async () => {
  const message = "Quản trị viên Admin A đã thay đổi quyền tài khoản của bạn. Được cấp: Dự báo.";
  const server = inboxServer([
    { ...notice(1, "Nhập bảng mã bệnh thành công"), message: "Quản trị viên Admin A đã nhập bảng mã bệnh thành công." },
    { ...notice(2, "Forecast hoàn tất"), type: "forecast_completed", target_path: "/?section=forecast" },
    { ...notice(3, "Quyền tài khoản đã thay đổi"), type: "permissions_changed", target_path: null, message },
  ]);
  mount("notifications"); const grid = await table();
  expect(await screen.findByText("Nhập bảng mã bệnh thành công")).toBeInTheDocument();
  expect(screen.getByText("Dự đoán đã hoàn thành")).toBeInTheDocument();
  expect(screen.getByText(message)).toBeInTheDocument();
  await waitFor(() => expect(bell().querySelector("span")).toHaveTextContent("3"));
  const row = within(grid).getByText("Quyền tài khoản đã thay đổi").closest("tr")!;
  fireEvent.click(within(row).getByRole("button", { name: "Đánh dấu đã đọc" }));
  await waitFor(() => expect(bell().querySelector("span")).toHaveTextContent("2"));
  expect(server.rows()[2].read_at).not.toBeNull();
});

it("loads the server inbox and unread badge without reading or overwriting local history", async () => {
  const old = JSON.stringify([{ id: "old", title: "Legacy private content", read: false }]);
  localStorage.setItem(activityKey(7), old); localStorage.setItem("sd_notifications", "{broken legacy");
  const { requests } = inboxServer(); mount("notifications");
  await table(); expect(await screen.findByText("Notice 1")).toBeInTheDocument();
  await waitFor(() => expect(bell().querySelector("span")).toHaveTextContent("2"));
  expect(screen.queryByText("Legacy private content")).toBeNull();
  expect(localStorage.getItem(activityKey(7))).toBe(old);
  expect(localStorage.getItem("sd_notifications")).toBe("{broken legacy");
  expect(requests.mock.calls.filter(([url]) => String(url).includes("/api/notifications")).every(([, req]) => req.headers instanceof Headers && req.headers.has("Authorization"))).toBe(true);
});

it("marks one read, then all, and reloads the server count", async () => {
  const server = inboxServer(); mount("notifications"); const grid = await table();
  fireEvent.click(within(grid).getAllByRole("button", { name: "Đánh dấu đã đọc" })[0]);
  await waitFor(() => expect(bell().querySelector("span")).toHaveTextContent("1"));
  expect(server.rows()[0].read_at).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Đánh dấu tất cả đã đọc" }));
  await waitFor(() => expect(bell().querySelector("span")).toBeNull());
  expect(server.rows().every(r => r.read_at !== null)).toBe(true);
});

it("confirms clear-all and retains legacy history", async () => {
  localStorage.setItem(activityKey(7), "legacy retained");
  const server = inboxServer(); mount("notifications"); await table();
  fireEvent.click(screen.getByRole("button", { name: "Xóa tất cả thông báo" }));
  expect(server.requests.mock.calls.some(([, req]) => req.method === "DELETE")).toBe(false);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Hủy" }));
  expect(server.rows()).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Xóa tất cả thông báo" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Xác nhận" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(bell().querySelector("span")).toBeNull());
  expect(server.rows()).toHaveLength(0); expect(localStorage.getItem(activityKey(7))).toBe("legacy retained");
});

it("shows a real empty state from the server", async () => {
  inboxServer([]); mount("notifications");
  expect(await screen.findByText("Chưa có dữ liệu phù hợp.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Đánh dấu tất cả đã đọc" })).toBeDisabled();
});

it("shows loading until the inbox request completes", async () => {
  let complete!: (value: Response) => void;
  backend(url => url.pathname === "/api/notifications" ? new Promise(resolve => { complete = resolve; }) : undefined);
  mount("notifications"); await waitFor(() => expect(complete).toBeTypeOf("function"));
  expect(screen.getByText("Đang tải dữ liệu…")).toBeInTheDocument();
  await act(async () => complete(response({ items: [], total: 0, offset: 0, limit: 25 })));
  await screen.findByText("Chưa có dữ liệu phù hợp.");
});

it("shows missing-schema/network errors, retries, and never falls back to local notices", async () => {
  let failing = true;
  localStorage.setItem(activityKey(7), JSON.stringify([notice(9, "Do not display")]));
  backend(url => url.pathname.startsWith("/api/notifications") && failing ? response({ detail: { code: "NOTIFICATIONS_UNAVAILABLE", message: "Thông báo chưa sẵn sàng." } }, 503) : undefined);
  mount("notifications"); expect(await screen.findByRole("alert")).toHaveTextContent("Thông báo chưa sẵn sàng.");
  expect(screen.queryByText("Do not display")).toBeNull();
  failing = false; fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
  await screen.findByText("Chưa có dữ liệu phù hợp."); expect(screen.queryByRole("alert")).toBeNull();
});

it("failed mark-read retains server unread state and exposes retry", async () => {
  backend((url, req) => {
    if (req.method === "POST" && url.pathname.endsWith("/read")) return response({ detail: "Save denied" }, 503);
    if (url.pathname === "/api/notifications") return response({ items: [notice(1)], total: 1, offset: 0, limit: 25 });
    if (url.pathname.endsWith("/unread-count")) return response({ unread_count: 1 });
  });
  mount("notifications"); const grid = await table();
  fireEvent.click(within(grid).getByRole("button", { name: "Đánh dấu đã đọc" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Save denied");
  expect(bell().querySelector("span")).toHaveTextContent("1");
});

it("failed clear leaves confirmation open and does not announce deletion", async () => {
  backend((url, req) => {
    if (req.method === "DELETE") return response({ detail: "Clear denied" }, 503);
    if (url.pathname === "/api/notifications") return response({ items: [notice(1)], total: 1, offset: 0, limit: 25 });
  });
  mount("notifications"); await table();
  fireEvent.click(screen.getByRole("button", { name: "Xóa tất cả thông báo" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Xác nhận" }));
  expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("Clear denied");
});

it("paginates server data instead of downloading an unbounded inbox", async () => {
  const server = inboxServer(Array.from({ length: 27 }, (_, i) => notice(i + 1)));
  mount("notifications"); await table();
  const pager = screen.getByRole("navigation", { name: "Trang thông báo" });
  fireEvent.click(within(pager).getByRole("button", { name: "Trang sau" }));
  await screen.findByText("Notice 27");
  expect(server.requests.mock.calls.some(([url]) => String(url).includes("offset=25"))).toBe(true);
});

it("switching accounts clears old state before a slow request resolves", async () => {
  let owner = 7, complete!: (value: Response) => void;
  backend((url) => {
    if (url.pathname === "/api/auth/me") return response({ ...operator, id: owner });
    if (url.pathname === "/api/notifications" && owner === 7) return new Promise(resolve => { complete = resolve; });
    if (url.pathname === "/api/notifications") return response({ items: [notice(8, "Only account B")], total: 1, offset: 0, limit: 25 });
  });
  mount("notifications"); await waitFor(() => expect(complete).toBeTypeOf("function"));
  owner = 8; localStorage.setItem("sd_token", "account-b");
  fireEvent(window, new StorageEvent("storage", { key: "sd_token" }));
  await table(); await screen.findByText("Only account B");
  await act(async () => complete(response({ items: [notice(7, "Only account A")], total: 1, offset: 0, limit: 25 })));
  expect(screen.queryByText("Only account A")).toBeNull();
  expect(screen.getByText("Only account B")).toBeInTheDocument();
});

it("an older refresh cannot replace a newer server result", async () => {
  let slow = false, complete!: (value: Response) => void;
  backend(url => {
    if (url.pathname !== "/api/notifications") return undefined;
    if (slow) return new Promise(resolve => { complete = resolve; });
    return response({ items: [notice(1, "Current data")], total: 1, offset: 0, limit: 25 });
  });
  mount("notifications"); await table();
  slow = true; act(() => refreshActivity(7)); await waitFor(() => expect(complete).toBeTypeOf("function"));
  slow = false; act(() => refreshActivity(7)); await screen.findByText("Current data");
  await act(async () => complete(response({ items: [notice(2, "Stale data")], total: 1, offset: 0, limit: 25 })));
  expect(screen.queryByText("Stale data")).toBeNull();
});

it("a slow unread count from the old owner cannot reappear", async () => {
  let owner = 7, complete!: (value: Response) => void;
  backend(url => url.pathname.endsWith("/unread-count") && owner === 7 ? new Promise(resolve => { complete = resolve; }) : undefined);
  function Viewer({ id }: { id: number }) { const activity = useActivity(id); return <output>{activity.unread ?? "loading"}</output>; }
  const view = render(<Viewer id={7} />); await waitFor(() => expect(complete).toBeTypeOf("function"));
  owner = 8; view.rerender(<Viewer id={8} />); await screen.findByText("0");
  await act(async () => complete(response({ unread_count: 99 })));
  expect(screen.getByText("0")).toBeInTheDocument();
});

it("invalidation only reloads the original owner's reads and never creates client events", async () => {
  const requests = backend();
  function Viewer() { const activity = useActivity(7); return <output>{activity.unread ?? "loading"}</output>; }
  render(<Viewer />); await screen.findByText("0"); const before = requests.mock.calls.length;
  act(() => refreshActivity(8)); expect(requests.mock.calls).toHaveLength(before);
  act(() => refreshActivity(7)); await waitFor(() => expect(requests.mock.calls.length).toBeGreaterThan(before));
  expect(requests.mock.calls.every(([, req]) => !req.method || req.method === "GET")).toBe(true);
});

it("keeps badge preferences local, account-scoped and separate from server history", async () => {
  inboxServer(); setNotificationsEnabled(7, false); mount("notifications"); await table();
  expect(screen.getByText("Notice 1")).toBeInTheDocument(); expect(bell().querySelector("span")).toBeNull();
  act(() => setNotificationsEnabled(7, true)); await waitFor(() => expect(bell().querySelector("span")).toHaveTextContent("2"));
  expect(notificationsEnabled(8)).toBe(true); expect(localStorage.getItem(notificationPreferenceKey(8))).toBeNull();
});

it("restores and synchronizes notification preference without assigning old shared preferences", async () => {
  localStorage.setItem("sd_preferences", JSON.stringify({ notificationsEnabled: false, language: "en" }));
  function Viewer({ id }: { id: number }) { const preference = useNotificationPreference(id); return <output>{String(preference.enabled)}</output>; }
  const view = render(<Viewer id={7} />); expect(screen.getByText("true")).toBeInTheDocument();
  act(() => setNotificationsEnabled(7, false)); expect(screen.getByText("false")).toBeInTheDocument();
  view.rerender(<Viewer id={8} />); expect(screen.getByText("true")).toBeInTheDocument();
  localStorage.setItem(notificationPreferenceKey(8), JSON.stringify({ enabled: false }));
  fireEvent(window, new StorageEvent("storage", { key: notificationPreferenceKey(8) }));
  expect(screen.getByText("false")).toBeInTheDocument();
});

it("rejects malformed server lists and unread counts", async () => {
  backend(url => url.pathname === "/api/notifications" ? response({ items: [{}], total: 1, offset: 0, limit: 25 }) : response({ unread_count: -1 }));
  await expect(notificationApi.list(0, new AbortController().signal)).rejects.toThrow();
  await expect(notificationApi.unread(new AbortController().signal)).rejects.toThrow();
});
