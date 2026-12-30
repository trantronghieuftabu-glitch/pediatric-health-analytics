import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SignInGallery } from "../security/SignInGallery";
import SignInScreen from "../security/SignInScreen";
import { IdentityScope } from "../security/Identity";
import { LanguageScope } from "../state/locale";
import { prepareDom } from "./backendScenario";

function environment({ reduced = false, narrow = false } = {}) {
  const queries = new Map<string, { matches: boolean; listeners: Set<() => void> }>();
  vi.stubGlobal("matchMedia", vi.fn((query: string) => {
    const state = { matches: query.includes("reduced-motion") ? reduced : narrow, listeners: new Set<() => void>() };
    queries.set(query, state);
    return { get matches() { return state.matches; }, addEventListener: (_: string, fn: () => void) => state.listeners.add(fn), removeEventListener: (_: string, fn: () => void) => state.listeners.delete(fn) };
  }));
  return queries;
}
const images = () => [...document.querySelectorAll<HTMLImageElement>(".mc-signin-gallery > img")];
const current = () => images().findIndex(image => image.dataset.active === "true");
function loaded() { images().forEach(image => fireEvent.load(image)); }
function tick(ms = 6500) { act(() => vi.advanceTimersByTime(ms)); }

beforeEach(() => { prepareDom(); environment(); vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("uses three local illustrations and crossfades only after the next image has loaded", () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  render(<SignInGallery />);
  expect(images()).toHaveLength(3);
  expect(images().every(image => image.getAttribute("src")?.startsWith("/assets/login/"))).toBe(true);
  fireEvent.load(images()[0]); tick(13000);
  expect(current()).toBe(0);
  expect(screen.getByRole("button", { name: "Ảnh tiếp theo" })).toBeDisabled();
  fireEvent.load(images()[2]); tick();
  expect(current()).toBe(2);
  expect(images()[0]).toHaveAttribute("aria-hidden", "true");
  expect(images()[2]).toHaveAttribute("aria-hidden", "false");
  expect(fetcher).not.toHaveBeenCalled();
});

it("cycles smoothly through loaded images without replacing image DOM nodes", () => {
  render(<SignInGallery />); const original = images(); loaded();
  tick(); expect(current()).toBe(1);
  tick(); expect(current()).toBe(2);
  tick(); expect(current()).toBe(0);
  expect(images()).toEqual(original);
});

it("pauses on hover/focus and resumes only after interaction leaves the gallery", () => {
  render(<SignInGallery />); loaded();
  const region = screen.getByRole("region", { name: "Không gian chăm sóc trẻ em" });
  fireEvent.mouseEnter(region); tick(20000); expect(current()).toBe(0);
  fireEvent.mouseLeave(region); tick(); expect(current()).toBe(1);
  const next = screen.getByRole("button", { name: "Ảnh tiếp theo" });
  fireEvent.focus(next); tick(20000); expect(current()).toBe(1);
  fireEvent.blur(next, { relatedTarget: document.body }); tick(); expect(current()).toBe(2);
});

it("provides previous/next, dots, keyboard navigation and an explicit pause control", () => {
  render(<SignInGallery />); loaded();
  fireEvent.click(screen.getByRole("button", { name: "Ảnh tiếp theo" })); expect(current()).toBe(1);
  expect(screen.getByRole("button", { name: "Tiếp tục chuyển ảnh" })).toHaveAttribute("aria-pressed", "true");
  tick(20000); expect(current()).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "Ảnh trước" })); expect(current()).toBe(0);
  const third = screen.getByRole("button", { name: /^Ảnh 3:/ });
  fireEvent.click(third); expect(current()).toBe(2); expect(third).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(third, { key: "ArrowRight" }); expect(current()).toBe(0);
  fireEvent.keyDown(third, { key: "ArrowLeft" }); expect(current()).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "Tiếp tục chuyển ảnh" })); tick(); expect(current()).toBe(0);
});

it.each([{ reduced: true }, { narrow: true }])("does not auto-rotate for environment %j", settings => {
  environment(settings); render(<SignInGallery />); loaded(); tick(30000);
  expect(current()).toBe(0);
  fireEvent.click(screen.getByRole("button", { name: "Ảnh tiếp theo" })); expect(current()).toBe(1);
  if (settings.reduced) expect(screen.getByRole("button", { name: "Tiếp tục chuyển ảnh" })).toBeDisabled();
});

it("stops on a hidden tab and restarts a fresh delay when the tab becomes visible", () => {
  render(<SignInGallery />); loaded();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  fireEvent(document, new Event("visibilitychange")); tick(20000); expect(current()).toBe(0);
  visibility.mockReturnValue("visible"); fireEvent(document, new Event("visibilitychange")); tick(6400); expect(current()).toBe(0);
  tick(100); expect(current()).toBe(1);
});

it("removes its timer and environment listeners when Login unmounts", () => {
  const queries = environment(), page = render(<SignInGallery />); loaded();
  expect(vi.getTimerCount()).toBe(1);
  page.unmount(); expect(vi.getTimerCount()).toBe(0);
  expect([...queries.values()].every(query => query.listeners.size === 0)).toBe(true);
});

it("falls back to a loaded image and preserves the form even if every image fails", () => {
  render(<IdentityScope><SignInScreen /></IdentityScope>); loaded();
  fireEvent.change(screen.getByLabelText("Tên đăng nhập"), { target: { value: "operator" } });
  fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "private-input" } });
  fireEvent.error(images()[0]); expect(current()).toBe(1);
  fireEvent.error(images()[1]); fireEvent.error(images()[2]);
  expect(screen.getByText("Ảnh minh họa hiện chưa tải được.")).toBeInTheDocument();
  expect(screen.getByLabelText("Tên đăng nhập")).toHaveValue("operator");
  expect(screen.getByLabelText("Mật khẩu")).toHaveValue("private-input");
  expect(screen.getByRole("button", { name: "Đăng nhập" })).toBeEnabled();
  expect(JSON.stringify(localStorage)).not.toContain("private-input");
});

it("image changes preserve credentials, error workflow, Parent link and live VI/EN labels", () => {
  render(<LanguageScope><IdentityScope><SignInScreen /></IdentityScope></LanguageScope>); loaded();
  fireEvent.change(screen.getByLabelText("Tên đăng nhập"), { target: { value: "operator" } });
  fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "private-input" } });
  fireEvent.click(screen.getByRole("button", { name: "Ảnh tiếp theo" }));
  expect(screen.getByLabelText("Mật khẩu")).toHaveValue("private-input");
  fireEvent.click(screen.getByRole("button", { name: "Hiện mật khẩu" }));
  expect(screen.getByLabelText("Mật khẩu")).toHaveAttribute("type", "text");
  fireEvent.change(screen.getByRole("combobox", { name: "Ngôn ngữ" }), { target: { value: "en" } });
  expect(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Next image" })).toBeEnabled();
  expect(screen.getByRole("link", { name: "Parent portal" })).toHaveAttribute("href", "/phu-huynh");
  expect(screen.getByLabelText("Username")).toHaveValue("operator");
  expect(screen.queryByText(/Google|Apple|Đăng ký|Forgot password/)).toBeNull();
});
