import { openChartData } from "./chartDetailsScenario";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdminThemeProvider, useAdminTheme, useChartMotion } from "../theme/AdminTheme";
import { semanticTokens, themes, themeStorageKey, themeTokens, validTheme, accountThemeKey } from "../theme/themes";
import { Plot } from "../interface/Plot";
import { RecordGrid, csvContent, displayCell } from "../interface/RecordGrid";
import { reportHtml } from "../reporting/reportData";
import { reportColumnLabel, reportSummary } from "../reporting/reportPresentation";
import { backend, mount, prepareDom, response } from "./backendScenario";

function media(initial = false) {
  const listeners = new Set<() => void>();
  const query = { matches: initial, addEventListener: (_: string, fn: () => void) => listeners.add(fn), removeEventListener: (_: string, fn: () => void) => listeners.delete(fn) };
  vi.stubGlobal("matchMedia", vi.fn(() => query));
  return (value: boolean) => act(() => { query.matches = value; listeners.forEach((fn) => fn()); });
}
function Probe() {
  const theme = useAdminTheme(), motion = useChartMotion(20), dense = useChartMotion(200);
  return <div data-testid="theme-probe" data-theme={theme.id} data-motion={motion.isAnimationActive} data-dense={dense.isAnimationActive} style={theme.tokens}>
    <button onClick={() => theme.choose("ocean")}>Ocean</button><button onClick={() => theme.choose("minimal")}>Minimal</button><button onClick={() => theme.choose("midnight")}>Midnight</button>
  </div>;
}
beforeEach(() => { prepareDom(); media(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each(["invalid", "constructor", "toString", ""])('invalid stored theme "%s" falls back without altering other preferences', (stored) => {
  localStorage.setItem(themeStorageKey, stored); localStorage.setItem("sd_preferences", '{"language":"vi"}');
  render(<AdminThemeProvider><Probe /></AdminThemeProvider>);
  expect(screen.getByTestId("theme-probe")).toHaveAttribute("data-theme", "light");
  expect(localStorage.getItem("sd_preferences")).toBe('{"language":"vi"}');
  expect(validTheme(stored)).toBe("light");
});

it("persists and restores the selected theme while Minimal disables chart motion", () => {
  render(<AdminThemeProvider><Probe /></AdminThemeProvider>);
  const probe = screen.getByTestId("theme-probe");
  expect(probe).toHaveAttribute("data-motion", "true");
  expect(probe).toHaveAttribute("data-dense", "false");
  fireEvent.click(screen.getByText("Ocean"));
  expect(probe.style.getPropertyValue("--mc-green")).toBe(themes.ocean.primary);
  expect(probe.style.getPropertyValue("--mc-chart-series-1")).toBe(themes.ocean.palette[0]);
  expect(localStorage.getItem(themeStorageKey)).toBe("ocean");
  fireEvent.click(screen.getByText("Minimal"));
  expect(probe).toHaveAttribute("data-motion", "false");
  expect(probe.style.getPropertyValue("--mc-shadow-panel")).toBe("none");
  cleanup(); render(<AdminThemeProvider><Probe /></AdminThemeProvider>);
  expect(screen.getByTestId("theme-probe")).toHaveAttribute("data-theme", "minimal");
});

it("OS reduced motion overrides animated themes and updates live", () => {
  const change = media(true);
  render(<AdminThemeProvider><Probe /></AdminThemeProvider>);
  expect(screen.getByTestId("theme-probe")).toHaveAttribute("data-motion", "false");
  change(false);
  expect(screen.getByTestId("theme-probe")).toHaveAttribute("data-motion", "true");
  change(true); fireEvent.click(screen.getByText("Ocean"));
  expect(screen.getByTestId("theme-probe")).toHaveAttribute("data-motion", "false");
});

it("the saved accessibility preference disables animation independently of theme", () => {
  render(<AdminThemeProvider reducedMotion><Probe /></AdminThemeProvider>);
  fireEvent.click(screen.getByText("Ocean"));
  expect(screen.getByTestId("theme-probe")).toHaveAttribute("data-motion", "false");
});

it("semantic roles stay independent of the accent, with readable dark variants", () => {
  for (const id of Object.keys(themes) as (keyof typeof themes)[]) {
    for (const [key, value] of Object.entries(semanticTokens)) {
      if (id !== "midnight") expect(themeTokens(id)).toHaveProperty(key, value);
      else expect(themeTokens(id)).toHaveProperty(key);
    }
  }
  expect(themeTokens("ocean")["--mc-chart-series-1"]).not.toBe(themeTokens("midnight")["--mc-chart-series-1"]);
  expect(validTheme("healthcare")).toBe("ocean");
});

it("header theme selection updates only the workspace, without a reload or API write", async () => {
  const requests = backend(); mount();
  await screen.findByRole("figure", { name: "Lượt bệnh viện theo năm" });
  const root = document.querySelector<HTMLElement>(".mc-workspace")!;
  const count = requests.mock.calls.length;
  fireEvent.click(screen.getByLabelText("Giao diện / Chủ đề"));
  fireEvent.click(screen.getByRole("button", { name: /Midnight Intelligence/ }));
  expect(root).toHaveAttribute("data-admin-theme", "midnight");
  expect(root.style.getPropertyValue("--mc-green")).toBe(themes.midnight.primary);
  expect(localStorage.getItem(accountThemeKey(7))).toBe("midnight");
  expect(screen.getByRole("dialog", { name: "Chọn chủ đề giao diện" })).toBeVisible();
  expect(document.documentElement.style.getPropertyValue("--mc-green")).toBe("");
  expect(document.body.style.getPropertyValue("--mc-green")).toBe("");
  expect(requests.mock.calls.length).toBe(count);
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it("stored Admin theme does not introduce a selector or workspace scope into Login", async () => {
  localStorage.setItem(themeStorageKey, "ocean");
  backend((url) => url.pathname === "/api/auth/me" ? response({ detail: "Not authenticated" }, 401) : undefined);
  mount(); await screen.findByLabelText("Tên đăng nhập");
  expect(document.querySelector(".mc-workspace")).toBeNull();
  expect(screen.queryByLabelText("Giao diện / Chủ đề")).toBeNull();
});

const large = Array.from({ length: 200 }, (_, index) => ({ label: `Group ${String(index + 1).padStart(3, "0")}`, cases: 200 - index }));
it("focus mode bounds a 200-group chart, paginates the full table, supports search and restores keyboard focus", async () => {
  const before = JSON.stringify(large);
  render(<div className="mc-app"><Plot title="Large ranking" horizontal mode="bar" records={large} dimensions={[{ key: "cases", label: "Lượt" }]} /></div>);
  const opener = screen.getByRole("button", { name: "Phóng to · Large ranking" }); opener.focus(); fireEvent.click(opener);
  const dialog = screen.getByRole("dialog", { name: "Large ranking" });
  expect(within(dialog).getByRole("button", { name: "Đóng biểu đồ" })).toHaveFocus();
  await openChartData("Dữ liệu biểu đồ", dialog);
  const table = within(dialog).getByRole("table", { name: "Dữ liệu biểu đồ" });
  expect(within(table).getAllByRole("row")).toHaveLength(21);
  fireEvent.change(within(dialog).getByLabelText("Dữ liệu biểu đồ · Số dòng mỗi trang"), { target: { value: "50" } });
  expect(within(table).getAllByRole("row")).toHaveLength(51);
  fireEvent.change(within(dialog).getByLabelText("Số mục hiển thị"), { target: { value: "8" } });
  expect(within(dialog).queryByRole("navigation", { name: "Phân trang biểu đồ" })).toBeNull();
  expect(within(dialog).getByRole("table", { name: "Large ranking · Số liệu" }).querySelectorAll("tbody tr")).toHaveLength(8);
  fireEvent.change(within(dialog).getByLabelText("Tìm trong biểu đồ"), { target: { value: "064" } });
  expect(within(table).getAllByRole("row")).toHaveLength(2);
  expect(within(table).getByText("Group 064")).toBeVisible();
  expect(within(table).getByText("137")).toBeVisible();
  fireEvent(dialog, new Event("cancel", { bubbles: false, cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull(); expect(opener).toHaveFocus();
  expect(screen.queryByRole("cell", { name: "Group 011" })).toBeNull();
  expect(JSON.stringify(large)).toBe(before);
});

it("time-series focus provides a range control and local filters without changing source observations", async () => {
  const records = Array.from({ length: 24 }, (_, index) => ({ label: `${2024 + Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, "0")}`, cases: index === 5 ? null : index }));
  const before = JSON.stringify(records);
  render(<div className="mc-app"><Plot title="Timeline" records={records} dimensions={[{ key: "cases", label: "Lượt" }]} /></div>);
  fireEvent.click(screen.getByRole("button", { name: "Phóng to · Timeline" }));
  const dialog = screen.getByRole("dialog");
  await waitFor(() => expect(dialog.querySelector(".recharts-brush")).not.toBeNull());
  fireEvent.change(within(dialog).getByLabelText("Từ kỳ"), { target: { value: "2025-01" } });
  await openChartData("Dữ liệu biểu đồ", dialog);
  expect(within(within(dialog).getByRole("table", { name: "Dữ liệu biểu đồ" })).getAllByRole("row")).toHaveLength(13);
  fireEvent.click(within(dialog).getByRole("button", { name: "Đặt lại" }));
  expect(within(dialog).getByLabelText("Từ kỳ")).toHaveValue("");
  expect(JSON.stringify(records)).toBe(before);
});

it("a Top 10 donut keeps every group and its full scope when searching the expanded table", async () => {
  const rows = large.slice(0, 10);
  render(<div className="mc-app"><Plot title="Composition" mode="donut" categoryKind="disease" scopeIsFinal records={rows} dimensions={[{ key: "cases", label: "Lượt" }]} /></div>);
  const figure = screen.getByRole("figure", { name: "Composition" });
  await waitFor(() => expect(figure.querySelectorAll(".recharts-pie-sector")).toHaveLength(10));
  const legend = screen.getByRole("list", { name: "Composition" });
  expect(within(legend).getAllByRole("listitem")).toHaveLength(10);
  const fills = [...figure.querySelectorAll(".recharts-pie-sector path")].map((node) => node.getAttribute("fill"));
  const swatch = document.createElement("i");
  expect([...legend.querySelectorAll("i")].map(node => node.style.background)).toEqual(fills.map(fill => {
    swatch.style.background = fill!;
    return swatch.style.background;
  }));
  fireEvent.click(screen.getByRole("button", { name: "Phóng to · Composition" }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).queryByLabelText("Số mục hiển thị")).toBeNull();
  fireEvent.change(within(dialog).getByLabelText("Tìm trong bảng dữ liệu"), { target: { value: "010" } });
  expect(dialog.querySelectorAll(".recharts-pie-sector")).toHaveLength(10);
});

it("table page size, sort, search and full CSV keep all permitted rows", () => {
  const rows = large.slice(0, 64);
  render(<div className="mc-app"><RecordGrid title="Records" records={rows} columns={[{ key: "label", label: "Nhóm bệnh" }, { key: "cases", label: "Số lượt" }]} /></div>);
  const table = screen.getByRole("table"); expect(within(table).getAllByRole("row")).toHaveLength(21);
  fireEvent.change(screen.getByLabelText("Records · Số dòng mỗi trang"), { target: { value: "10" } });
  expect(within(table).getAllByRole("row")).toHaveLength(11);
  fireEvent.click(screen.getByRole("button", { name: "Số lượt" }));
  expect(within(table).getAllByRole("row")[1]).toHaveTextContent("Group 064");
  fireEvent.change(screen.getByLabelText("Tìm trong Records"), { target: { value: "064" } });
  expect(within(table).getAllByRole("row")).toHaveLength(2);
  const csv = csvContent(rows, ["label", "cases"], ["Nhóm bệnh", "Số lượt"]);
  expect(csv.split("\r\n")).toHaveLength(65); expect(csv).toContain('"Nhóm bệnh","Số lượt"'); expect(csv).toContain('"Group 064","137"');
});

it.each([
  ["calendar", "/api/reports/by-month-year"], ["annual", "/api/reports/by-month-year"], ["age", "/api/reports/by-age-months"],
  ["groups", "/api/dashboard/monthly-statistics"], ["leading", "/api/dashboard/top-disease-groups"], ["seasonal", "/api/dashboard/seasonal-summary"], ["forecast", "/api/forecast/group-summary"],
])("report type %s keeps its real read route and friendly headers", async (kind, path) => {
  const requests = backend(); mount("reports");
  await openChartData("Bảng báo cáo");
  await screen.findByRole("table", { name: "Bảng báo cáo" });
  fireEvent.change(screen.getByLabelText("Loại báo cáo"), { target: { value: kind } });
  await openChartData("Bảng báo cáo");
  const table = await screen.findByRole("table", { name: "Bảng báo cáo" });
  expect(within(table).getAllByRole("columnheader").every((header) => !header.textContent?.includes("_"))).toBe(true);
  expect(requests.mock.calls.some(([url]) => String(url).startsWith(path))).toBe(true);
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
  if (["leading", "seasonal"].includes(kind)) { expect(screen.queryByLabelText("Từ tháng")).toBeNull(); expect(screen.queryByLabelText("Đến tháng")).toBeNull(); }
  if (kind === "forecast") { expect(screen.getByLabelText("Tháng dự báo")).toBeVisible(); expect(screen.queryByLabelText("Đến tháng")).toBeNull(); }
});

it("report focus never refetches or truncates exportable source rows", async () => {
  const rows = large.map((row) => ({ disease_group: row.label, case_count: row.cases }));
  const requests = backend((url) => url.pathname === "/api/dashboard/top-disease-groups" ? response(rows) : undefined);
  mount("reports"); await openChartData("Bảng báo cáo"); await screen.findByRole("table", { name: "Bảng báo cáo" });
  fireEvent.change(screen.getByLabelText("Loại báo cáo"), { target: { value: "leading" } });
  const opener = await screen.findByRole("button", { name: "Phóng to · Biểu đồ báo cáo" }); const count = requests.mock.calls.length;
  fireEvent.click(opener); const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Tìm trong biểu đồ"), { target: { value: "200" } });
  await openChartData("Dữ liệu biểu đồ", dialog);
  expect(within(within(dialog).getByRole("table", { name: "Dữ liệu biểu đồ" })).getByText("Group 200")).toBeVisible();
  fireEvent.click(within(dialog).getByRole("button", { name: "Đóng biểu đồ" }));
  expect(requests.mock.calls.length).toBe(count);
  const html = reportHtml("Báo cáo", ["disease_group", "case_count"], rows, { disease_group: "Nhóm bệnh", case_count: "Số lượt" });
  expect(html).toContain("Group 200"); expect(html).toContain('<th scope="col">Nhóm bệnh</th>'); expect(html).toContain("@media print");
  expect(html).not.toContain("<aside"); expect(html).not.toContain("<nav");
});

it("report summaries do not turn missing counts into zero or invented actuals", () => {
  expect(reportSummary([{ disease_group: "A", case_count: null }]).total).toBeUndefined();
  expect(reportSummary([{ disease_group: "A", predicted_cases: 22 }]).total).toBeUndefined();
  expect(reportSummary([{ disease_group: "A", case_count: 0 }, { disease_group: "B", case_count: 12 }])).toMatchObject({ total: 12, groups: 2 });
  expect(reportColumnLabel("age_bucket", "vi")).toBe("Nhóm tuổi");
  expect(displayCell(2025, "year", "vi")).toBe("2025");
  expect(displayCell(1234, "case_count", "vi")).toBe("1.234");
  expect(displayCell(1234, "user_id", "vi")).toBe("1234");
});
