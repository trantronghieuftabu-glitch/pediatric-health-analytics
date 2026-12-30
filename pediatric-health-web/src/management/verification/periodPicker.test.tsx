import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { PeriodPicker } from "../interface/PeriodPicker";
import { backend, mount, pickManualPeriod, prepareDom, response } from "./backendScenario";
import { screenStorageKey } from "../state/screenState";
import { accountThemeKey } from "../theme/themes";

// Isolated source fixture, not production options. Include all 52 observed periods.
const periods = Array.from({ length: 52 }, (_, index) => `${2021 + Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, "0")}`);
const rows = periods.map(period => ({ period, year: Number(period.slice(0, 4)), month: Number(period.slice(5)) }));
beforeAll(async () => { await Promise.all([import("../analytics/TrendStudy"), import("../analytics/SeasonStudy")]); });
beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function Harness({ source = periods, loading = false, disabled = false }: { source?: string[]; loading?: boolean; disabled?: boolean }) {
  const [value, change] = useState("");
  return <div className="mc-app"><div className="mc-workspace" data-admin-theme="ocean">
    <PeriodPicker label="Từ kỳ" value={value} change={change} periods={source} loading={loading} ready={!loading} disabled={disabled} />
    <output data-testid="value">{value}</output><button type="button">Outside</button>
  </div></div>;
}
function open(label = "Từ kỳ") {
  fireEvent.click(screen.getByRole("button", { name: label }));
  return screen.getByRole("dialog", { name: `${label} · Chọn kỳ` });
}
function choose(label: string, month: string) { fireEvent.click(within(open(label)).getByRole("option", { name: month })); }
function sourceBackend(extra?: Parameters<typeof backend>[0]) {
  return backend((url, init) => extra?.(url, init) || (url.pathname === "/api/dashboard/periods" ? response(rows) : undefined));
}

it("uses all actual source periods newest first, searches month/year, and clears a bound", () => {
  render(<Harness />);
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toHaveTextContent("Tất cả kỳ");
  const menu = open();
  const options = within(menu).getAllByRole("option");
  expect(options).toHaveLength(53);
  expect(options[1]).toHaveTextContent("04/2025"); expect(options.at(-1)).toHaveTextContent("01/2021");
  const search = within(menu).getByRole("searchbox");
  fireEvent.change(search, { target: { value: "2024" } });
  expect(within(menu).getAllByRole("option")).toHaveLength(12);
  fireEvent.change(search, { target: { value: "04/2025" } });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(screen.getByTestId("value")).toHaveTextContent("2025-04");
  expect(screen.queryByRole("dialog")).toBeNull();
  choose("Từ kỳ", "Tất cả kỳ");
  expect(screen.getByTestId("value")).toBeEmptyDOMElement();
  expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
});

it("supports calendar selection and typed YYYY-MM without persistent manual inputs", async () => {
  render(<Harness />);
  expect(document.querySelector('input[type="month"]')).toBeNull();
  await pickManualPeriod("Từ kỳ", "2025-02", "month");
  expect(screen.getByTestId("value")).toHaveTextContent("2025-02");
  expect(document.querySelector('input[type="month"]')).toBeNull();
  await pickManualPeriod("Từ kỳ", " 2024-12 ");
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toHaveTextContent("12/2024");
  expect(screen.getByTestId("value")).toHaveTextContent("2024-12");
});

it.each(["2025-00", "2025-13", "2025-1", "bad-date", "0000-01"])("rejects malformed manual period %s without changing the bound", async value => {
  render(<Harness />);
  await pickManualPeriod("Từ kỳ", value);
  expect(screen.getByRole("alert")).toHaveTextContent("Nhập đúng YYYY-MM");
  expect(screen.getByTestId("value")).toBeEmptyDOMElement();
  fireEvent.keyDown(screen.getByLabelText("Tháng/năm"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("retains out-of-range and unobserved manual periods, with separate warnings", async () => {
  render(<Harness source={["2025-04", "2025-01", "invalid", "2025-04"]} />);
  expect(within(open()).getAllByRole("option")).toHaveLength(3);
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
  await pickManualPeriod("Từ kỳ", "2025-02");
  expect(screen.getByText(/chưa được ghi nhận/)).toBeVisible();
  expect(screen.getByTestId("value")).toHaveTextContent("2025-02");
  await pickManualPeriod("Từ kỳ", "2026-11");
  expect(screen.getByText(/ngoài phạm vi nguồn/)).toBeVisible();
  expect(screen.getByTestId("value")).toHaveTextContent("2026-11");
  choose("Từ kỳ", "Tất cả kỳ");
  expect(document.querySelector(".mc-period-warning")).toBeNull();
});

it("has keyboard selection, Escape focus return, and closes when focus leaves the popup", () => {
  render(<Harness />);
  const trigger = screen.getByRole("button", { name: "Từ kỳ" });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const search = screen.getByRole("searchbox"); expect(search).toHaveFocus();
  fireEvent.keyDown(search, { key: "ArrowDown" });
  expect(screen.getByRole("option", { name: "Tất cả kỳ" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "End" });
  expect(screen.getByRole("option", { name: "01/2021" })).toHaveFocus();
  fireEvent.click(document.activeElement!);
  expect(trigger).toHaveFocus(); expect(trigger).toHaveTextContent("01/2021");
  open(); fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
  expect(trigger).toHaveFocus();
  open(); fireEvent.focusOut(screen.getByRole("searchbox"), { relatedTarget: screen.getByRole("button", { name: "Outside" }) });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps manual entry usable while catalogue loads, and honors explicit disabled", async () => {
  const app = render(<Harness loading />);
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toHaveAttribute("aria-busy", "true");
  expect(within(open()).getByRole("status")).toHaveTextContent("Đang tải các kỳ");
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
  await pickManualPeriod("Từ kỳ", "2025-01");
  expect(screen.getByTestId("value")).toHaveTextContent("2025-01");
  app.rerender(<Harness disabled />);
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Từ kỳ" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("portals inside the theme owner and clamps its placement at a small viewport edge", () => {
  vi.stubGlobal("innerWidth", 390); vi.stubGlobal("innerHeight", 390);
  render(<Harness />);
  const trigger = screen.getByRole("button", { name: "Từ kỳ" });
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({ top: 330, bottom: 374, left: 300, right: 520, width: 220, height: 44, x: 300, y: 330, toJSON() {} });
  const menu = open();
  expect(menu.closest(".mc-workspace")).toHaveAttribute("data-admin-theme", "ocean");
  expect(menu.style.width).toBe("300px"); expect(menu.style.left).toBe("78px");
  expect(menu.style.bottom).toBe("68px"); expect(Number.parseFloat(menu.style.maxHeight)).toBeLessThanOrEqual(314);
});

it("Trend sends the same API parameters from list choices and can clear either bound", async () => {
  const calls = sourceBackend(); mount("disease-trend-analysis");
  await screen.findByRole("button", { name: "Từ kỳ" });
  await waitFor(() => expect(calls.mock.calls.some(([url]) => String(url).startsWith("/api/dashboard/periods"))).toBe(true));
  await waitFor(() => expect(screen.getByRole("button", { name: "Từ kỳ" })).not.toHaveAttribute("aria-busy", "true"));
  choose("Từ kỳ", "01/2024"); choose("Đến kỳ", "04/2025");
  await waitFor(() => expect(calls.mock.calls.some(([url]) => String(url).includes("start_period=2024-01") && String(url).includes("end_period=2025-04"))).toBe(true));
  choose("Từ kỳ", "Tất cả kỳ");
  await waitFor(() => expect(calls.mock.calls.some(([url]) => String(url).includes("disease-trend?") && !String(url).includes("start_period=") && String(url).includes("end_period=2025-04"))).toBe(true));
  choose("Đến kỳ", "Tất cả kỳ");
  expect(screen.getByRole("button", { name: "Đến kỳ" })).toHaveTextContent("Tất cả kỳ");
});

it("Trend rejects reversed ranges without swapping or sending invalid requests", async () => {
  const calls = sourceBackend(); mount("disease-trend-analysis");
  await screen.findByRole("button", { name: "Từ kỳ" });
  await pickManualPeriod("Từ kỳ", "2025-04");
  const before = calls.mock.calls.filter(([url]) => String(url).includes("/disease-trend?")).length;
  await pickManualPeriod("Đến kỳ", "2025-01");
  expect(screen.getByRole("alert")).toHaveTextContent("Khoảng kỳ không hợp lệ");
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toHaveTextContent("04/2025");
  expect(screen.getByRole("button", { name: "Đến kỳ" })).toHaveTextContent("01/2025");
  expect(calls.mock.calls.filter(([url]) => String(url).includes("/disease-trend?")).length).toBe(before);
});

it("an unobserved range has an empty state, while an observed zero remains a measured zero", async () => {
  sourceBackend(url => url.pathname.endsWith("/disease-trend")
    ? response(url.searchParams.get("start_period") === "2026-11" ? [] : [{ period: "2025-04", case_count: 0 }]) : undefined);
  mount("disease-trend-analysis");
  await waitFor(() => expect(document.querySelector(".mc-analysis-summary")).not.toBeNull());
  expect(document.querySelector(".mc-analysis-summary dd")).toHaveTextContent("0");
  await pickManualPeriod("Từ kỳ", "2026-11");
  expect(await screen.findByText("Không có dữ liệu ghi nhận trong khoảng kỳ đã chọn.")).toBeVisible();
  expect(document.querySelector(".mc-analysis-summary")).toBeNull();
  expect(screen.getByText(/Kỳ ngoài phạm vi nguồn/)).toBeVisible();
});

it("Trend preserves RAM selections across navigation; reset and a fresh app clear them, keeping theme", async () => {
  sourceBackend(); localStorage.setItem(accountThemeKey(7), "ocean");
  localStorage.setItem(screenStorageKey(7, "disease-trend-analysis"), JSON.stringify({ version: 1, values: { from: "2026-11" } }));
  let app = mount("disease-trend-analysis&icd_from=2026-11");
  await screen.findByRole("button", { name: "Từ kỳ" });
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toHaveTextContent("Tất cả kỳ");
  await pickManualPeriod("Từ kỳ", "2024-01");
  fireEvent.click(screen.getByRole("link", { name: "Phân tích theo mùa" }));
  await screen.findByLabelText("Mùa");
  fireEvent.click(screen.getByRole("link", { name: "Xu hướng nhóm bệnh" }));
  expect(await screen.findByRole("button", { name: "Từ kỳ" })).toHaveTextContent("01/2024");
  fireEvent.click(screen.getByRole("button", { name: "Đặt lại mặc định" }));
  expect(await screen.findByRole("button", { name: "Từ kỳ" })).toHaveTextContent("Tất cả kỳ");
  await pickManualPeriod("Đến kỳ", "2025-04");
  app.unmount(); app = mount("disease-trend-analysis");
  expect(await screen.findByRole("button", { name: "Đến kỳ" })).toHaveTextContent("Tất cả kỳ");
  expect(document.querySelector(".mc-workspace")).toHaveAttribute("data-admin-theme", "ocean");
  expect(localStorage.getItem(screenStorageKey(7, "disease-trend-analysis"))).toBeNull();
  expect(location.search).not.toContain("2026-11");
});

it("catalogue failure is explicit and retry/refresh reload options without replacing a manual choice", async () => {
  let unavailable = true;
  const calls = sourceBackend(url => url.pathname === "/api/dashboard/periods" && unavailable ? response({ detail: "Cannot load periods" }, 503) : undefined);
  mount("disease-trend-analysis");
  const alert = await screen.findByRole("alert"); expect(alert).toHaveTextContent("Cannot load periods");
  await pickManualPeriod("Từ kỳ", "2024-01"); unavailable = false;
  fireEvent.click(within(alert).getByRole("button", { name: "Thử lại" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(screen.getByRole("button", { name: "Từ kỳ" })).toHaveTextContent("01/2024");
  const before = calls.mock.calls.filter(([url]) => String(url).startsWith("/api/dashboard/periods")).length;
  fireEvent.click(screen.getByRole("button", { name: "Làm mới số liệu" }));
  await waitFor(() => expect(calls.mock.calls.filter(([url]) => String(url).startsWith("/api/dashboard/periods")).length).toBeGreaterThan(before));
});
