import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import App from "../../app/App";
import { I18nProvider } from "../../lib/i18n";
import { backend, operator, prepareDom, response } from "./backendScenario";
beforeEach(prepareDom);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("official protected entry mounts the newly built login with no authenticated read", async () => {
  const requests = backend();
  render(
    <I18nProvider>
      <App />
    </I18nProvider>,
  );
  expect(
    await screen.findByRole("heading", { level: 1, name: "Đăng nhập" }),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Trang dành cho phụ huynh" }),
  ).toHaveAttribute("href", "/phu-huynh");
  expect(requests).not.toHaveBeenCalled();
});
it("official protected entry restores identity into the new dashboard", async () => {
  const requests = backend();
  localStorage.setItem("sd_token", "test-entry");
  render(
    <I18nProvider>
      <App />
    </I18nProvider>,
  );
  expect(
    await screen.findByRole("heading", { level: 1, name: "Tổng quan" }),
  ).toBeVisible();
  expect(
    requests.mock.calls.some(([url]) => String(url) === "/api/auth/me"),
  ).toBe(true);
  expect(
    requests.mock.calls.every(([, request]) => request.method === "GET"),
  ).toBe(true);
});
it("official entry keeps Staff out of the existing accounts deep link", async () => {
  const requests = backend((url) =>
    url.pathname === "/api/auth/me"
      ? response({
          ...operator,
          role: "staff",
          permissions: ["feature.dashboard"],
        })
      : undefined,
  );
  localStorage.setItem("sd_token", "test-staff-entry");
  history.replaceState({}, "", "/?section=settings&settingsTab=users");
  render(
    <I18nProvider>
      <App />
    </I18nProvider>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "chưa được cấp quyền",
  );
  await waitFor(() => {
    expect(requests.mock.calls.map(([url]) => new URL(String(url), "http://localhost").pathname).sort())
      .toEqual(["/api/auth/me", "/api/notifications/unread-count"]);
  });
});
