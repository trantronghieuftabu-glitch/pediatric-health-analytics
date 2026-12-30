import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdminThemeProvider, useAdminTheme } from "../theme/AdminTheme";
import { ThemeSelector } from "../theme/ThemeSelector";
import { themes, themeTokens, accountThemeKey, themeStorageKey } from "../theme/themes";
import { DiseaseChart } from "../analytics/diseases/DiseaseChart";
import { countTotal } from "../analytics/AnalysisSummary";
import { diseaseColor } from "../analytics/diseases/diseaseChartModel";
import { backend, mount, prepareDom, response } from "./backendScenario";
import { icdResult } from "./diseaseScenario";
import type { DiseaseView } from "../analytics/diseases/diseaseApi";

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function ThemeProbe() {
  const theme = useAdminTheme();
  return <div data-testid="theme" data-theme={theme.id} style={theme.tokens}><ThemeSelector /></div>;
}
it("drawer previews all five real palettes, applies instantly, closes with Escape and restores focus", () => {
  render(<AdminThemeProvider userId={12}><ThemeProbe /></AdminThemeProvider>);
  const opener = screen.getByLabelText("Giao diện / Chủ đề");
  opener.focus(); fireEvent.click(opener);
  const dialog = screen.getByRole("dialog", { name: "Chọn chủ đề giao diện" });
  expect(within(dialog).getByLabelText("Đóng giao diện")).toHaveFocus();
  for (const [id, theme] of Object.entries(themes)) {
    const button = within(dialog).getByRole("button", { name: new RegExp(theme.vi) });
    expect(button.querySelector<HTMLElement>(".mc-theme-preview")?.style.background).toBe(theme.ground.replace(/#([0-9a-f]{6})/i, (_match, hex) => `rgb(${parseInt(hex.slice(0,2),16)}, ${parseInt(hex.slice(2,4),16)}, ${parseInt(hex.slice(4),16)})`));
    fireEvent.click(button);
    expect(screen.getByTestId("theme")).toHaveAttribute("data-theme", id);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(dialog).toBeVisible();
    expect(localStorage.getItem(accountThemeKey(12))).toBe(id);
  }
  fireEvent(dialog, new Event("cancel", { bubbles: true, cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(opener).toHaveFocus();
});

it("theme choices are restored for the same account without leaking to another account", () => {
  render(<AdminThemeProvider userId={12}><ThemeProbe /></AdminThemeProvider>);
  fireEvent.click(screen.getByLabelText("Giao diện / Chủ đề"));
  fireEvent.click(screen.getByRole("button", { name: /Midnight Intelligence/ }));
  cleanup();
  render(<AdminThemeProvider userId={13}><ThemeProbe /></AdminThemeProvider>);
  expect(screen.getByTestId("theme")).toHaveAttribute("data-theme", "light");
  cleanup();
  render(<AdminThemeProvider userId={12}><ThemeProbe /></AdminThemeProvider>);
  expect(screen.getByTestId("theme")).toHaveAttribute("data-theme", "midnight");
});

it("an unsaved former Ocean default becomes Light, while an explicitly stored Ocean remains", () => {
  localStorage.setItem(themeStorageKey,"ocean");
  render(<AdminThemeProvider userId={12}><ThemeProbe /></AdminThemeProvider>);
  expect(screen.getByTestId("theme")).toHaveAttribute("data-theme","light");
  expect(localStorage.getItem(accountThemeKey(12))).toBeNull();
  expect(localStorage.getItem(themeStorageKey)).toBe("ocean");
  cleanup();localStorage.setItem(accountThemeKey(12),"ocean");
  render(<AdminThemeProvider userId={12}><ThemeProbe /></AdminThemeProvider>);
  expect(screen.getByTestId("theme")).toHaveAttribute("data-theme","ocean");
});

const pages = ["seasonal","age-analysis","monthly-disease-analysis","gender-analysis","disease-trend-analysis","areas",
  "icd-seasonal&icd=G01*","icd-age&icd=G01*","icd-monthly&icd=G01*","icd-gender&icd=G01*","icd-trend&icd=G01*","icd-areas&icd=G01*"];
it.each(pages)("%s keeps its screen, filters and reads intact when switching all themes", async page => {
  const calls = backend(url => {
    const view = url.pathname.match(/^\/api\/analytics\/diseases\/(seasonal|age|monthly|gender|trend|areas)$/)?.[1];
    return view ? response(icdResult(view as DiseaseView, ["G01*"])) : undefined;
  }); mount(page);
  await waitFor(() => expect(document.querySelector("[data-chart-kind], .recharts-surface")).not.toBeNull(), { timeout: 5000 });
  await waitFor(() => expect(screen.queryByText("Đang tải dữ liệu…")).toBeNull());
  const root = document.querySelector<HTMLElement>(".mc-workspace")!;
  const chart = document.querySelector("[data-chart-kind], .recharts-surface");
  const url = location.search, reads = calls.mock.calls.length;
  const fields = [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("main input,main select")].map(field => [field.name,field.value]);
  fireEvent.click(screen.getByLabelText("Giao diện / Chủ đề"));
  for (const [id, theme] of Object.entries(themes)) {
    fireEvent.click(screen.getByRole("button", { name: new RegExp(theme.vi) }));
    expect(root).toHaveAttribute("data-admin-theme", id);
    expect(root.style.getPropertyValue("--mc-surface")).toBe(theme.surface);
    expect(document.querySelector("[data-chart-kind], .recharts-surface")).toBe(chart);
  }
  expect(location.search).toBe(url);
  expect([...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("main input,main select")].map(field => [field.name,field.value])).toEqual(fields);
  expect(calls.mock.calls).toHaveLength(reads);
  expect(calls.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it.each(["seasonal","trend"] as const)("%s does not create a meaningless single-ICD composition", view => {
  const data = icdResult(view);
  render(<DiseaseChart data={data} title="Chart" />);
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(document.querySelector(".mc-disease-comparison-layout")).toBeNull();
});

it("summary totals preserve missing values and stable ICD colors preserve exact identities", () => {
  expect(countTotal([5,7])).toBe("12");
  expect(countTotal([5,null])).toBe("—");
  expect(countTotal([undefined])).toBe("—");
  expect(countTotal([0])).toBe("0");
  expect(countTotal([Infinity])).toBe("—");
  expect(diseaseColor("G01")).not.toBe(diseaseColor("G01*"));
});

function luminance(hex: string) {
  const rgb = hex.slice(1).match(/../g)!.map(value => parseInt(value,16)/255).map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
  return rgb[0]*.2126 + rgb[1]*.7152 + rgb[2]*.0722;
}
function contrast(a: string,b: string) { const values = [luminance(a),luminance(b)].sort((x,y) => y-x); return (values[0]+.05)/(values[1]+.05); }
it("sidebar collapse and expand retain their identity and behavior across all five themes", async () => {
  backend(); mount();
  await screen.findByRole("button", { name: "Thu gọn điều hướng" });
  for (const [id, theme] of Object.entries(themes)) {
    fireEvent.click(screen.getByLabelText("Giao diện / Chủ đề"));
    const dialog = screen.getByRole("dialog", { name: "Chọn chủ đề giao diện" });
    fireEvent.click(within(dialog).getByRole("button", { name: new RegExp(theme.vi) }));
    fireEvent.click(within(dialog).getByLabelText("Đóng giao diện"));
    const workspace = document.querySelector<HTMLElement>(".mc-workspace")!;
    const collapse = screen.getByRole("button", { name: "Thu gọn điều hướng" });
    expect(workspace).toHaveAttribute("data-admin-theme", id);
    expect(workspace.style.getPropertyValue("--mc-rail-text")).toBe(theme.railText);
    expect(collapse.closest(".mc-rail")).not.toBeNull();
    expect(collapse.querySelector(".lucide-chevrons-left")).not.toBeNull();
    fireEvent.click(collapse);
    expect(workspace).toHaveAttribute("data-compact", "true");
    const expand = screen.getByRole("button", { name: "Mở rộng điều hướng" });
    expect(expand).toBe(collapse);
    expect(expand.querySelector(".lucide-chevrons-right")).not.toBeNull();
    fireEvent.click(expand);
    expect(workspace).toHaveAttribute("data-compact", "false");
    expect(localStorage.getItem("graduation-console-compact")).toBe("no");
  }
});

it.each(Object.keys(themes) as (keyof typeof themes)[])("%s collapse text and inherited icon remain readable on rail and hover backgrounds", id => {
  const t = themes[id];
  const stops = t.rail.match(/#[0-9a-f]{6}/gi)!;
  const hover = (background: string) => "#" + [0, 1, 2].map(index => {
    const offset = 1 + index * 2;
    return Math.round(parseInt(t.railActive.slice(offset, offset + 2), 16) * .35
      + parseInt(background.slice(offset, offset + 2), 16) * .65).toString(16).padStart(2, "0");
  }).join("");
  for (const stop of stops) {
    expect(contrast(t.railText, stop)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.railText, hover(stop))).toBeGreaterThanOrEqual(4.5);
  }
});

it.each(Object.keys(themes) as (keyof typeof themes)[])("%s body, muted text, input and primary button tokens meet AA contrast mathematically", id => {
  const t = themes[id], tokens = themeTokens(id);
  for (const surface of [t.ground,t.surface,t.elevated,t.input]) {
    expect(contrast(t.ink,surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.muted,surface)).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(t.primary,tokens["--mc-on-primary"])).toBeGreaterThanOrEqual(4.5);
  expect(contrast(t.railActive,t.railActiveText)).toBeGreaterThanOrEqual(4.5);
});
