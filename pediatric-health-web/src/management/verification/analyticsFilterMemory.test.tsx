import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import ManagementApplication from "../application/ManagementApplication";
import { AnalyticsFilterScope, ScreenStateScope, screenStorageKey, stateRules, useSavedChoiceCheck, useSavedState } from "../state/screenState";
import { backend, mount, prepareDom } from "./backendScenario";
import { accountThemeKey } from "../theme/themes";
import { AnalyticsFilterPanel } from "../analytics/AnalyticsLayout";

beforeAll(async () => {
  await Promise.all([import("../analytics/SeasonStudy"), import("../analytics/AgeStudy"), import("../analytics/MonthlyStudy"),
    import("../analytics/GenderStudy"), import("../analytics/TrendStudy"), import("../analytics/AreaStudy"), import("../analytics/diseases/DiseaseStudy")]);
});
beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const pages = ["seasonal", "age-analysis", "monthly-disease-analysis", "gender-analysis", "disease-trend-analysis", "areas",
  "icd-seasonal", "icd-age", "icd-monthly", "icd-gender", "icd-trend", "icd-areas"];

function Probe({ catalogueValid = true }: { catalogueValid?: boolean }) {
  const [from, setFrom] = useSavedState("from", "", stateRules.period);
  const [groups, setGroups] = useSavedState<string[]>("groups", [], stateRules.strings());
  useSavedChoiceCheck("groups", true, catalogueValid || groups.length === 0, () => setGroups([]));
  return <AnalyticsFilterPanel refresh={() => {}}><input aria-label="From" value={from} onChange={e => setFrom(e.target.value)} />
    <button onClick={() => setGroups(["G01", "G01*", "A17.0†"])}>Choose groups</button>
    <output data-testid="groups">{JSON.stringify(groups)}</output></AnalyticsFilterPanel>;
}

function tree(page: string, open = true, userId = 7, valid = true) {
  return <AnalyticsFilterScope userId={userId}>{open && <ScreenStateScope key={page} userId={userId} screen={page}>
    <Probe catalogueValid={valid} />
  </ScreenStateScope>}</AnalyticsFilterScope>;
}

it.each(pages)("%s preserves RAM fields on screen remount, never on app remount", page => {
  const app = render(tree(page));
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2025-01" } });
  fireEvent.click(screen.getByRole("button", { name: "Choose groups" }));
  app.rerender(tree(page, false)); app.rerender(tree(page));
  expect(screen.getByLabelText("From")).toHaveValue("2025-01");
  expect(screen.getByTestId("groups")).toHaveTextContent('["G01","G01*","A17.0†"]');
  expect(localStorage.getItem(screenStorageKey(7, page))).toBeNull();
  expect(sessionStorage.length).toBe(0);
  app.unmount(); render(tree(page));
  expect(screen.getByLabelText("From")).toHaveValue("");
  expect(screen.getByTestId("groups")).toHaveTextContent("[]");
});

it("separate screens retain independent ranges; reset clears only the active screen", () => {
  const app = render(tree("seasonal"));
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2024-01" } });
  app.rerender(tree("age-analysis"));
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2025-01" } });
  fireEvent.click(screen.getByRole("button", { name: "Đặt lại mặc định" }));
  expect(screen.getByLabelText("From")).toHaveValue("");
  app.rerender(tree("seasonal")); expect(screen.getByLabelText("From")).toHaveValue("2024-01");
  app.rerender(tree("age-analysis")); expect(screen.getByLabelText("From")).toHaveValue("");
});

it("switching accounts and returning to the old account never reuses the old session's filters", () => {
  const app = render(tree("age-analysis"));
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2025-01" } });
  app.rerender(tree("age-analysis", true, 8)); expect(screen.getByLabelText("From")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2024-01" } });
  app.rerender(tree("age-analysis")); expect(screen.getByLabelText("From")).toHaveValue("");
});

it("restored RAM catalogue references are still revalidated when no longer permitted", async () => {
  const app = render(tree("disease-trend-analysis"));
  fireEvent.click(screen.getByRole("button", { name: "Choose groups" }));
  app.rerender(tree("disease-trend-analysis", false));
  app.rerender(tree("disease-trend-analysis", true, 7, false));
  await waitFor(() => expect(screen.getByTestId("groups")).toHaveTextContent("[]"));
  expect(await screen.findByText(/Một số lựa chọn đã lưu/)).toBeVisible();
});

it("Analytics RAM works even when browser storage rejects every Analytics access", () => {
  for (const method of ["getItem", "setItem", "removeItem"] as const) {
    const original = Storage.prototype[method];
    vi.spyOn(Storage.prototype, method).mockImplementation(function (this: Storage, key: string, value?: string) {
      if (key.startsWith("graduation:admin-ui:")) throw new DOMException("Disabled", "SecurityError");
      return original.call(this, key, value!);
    });
  }
  const app = render(tree("icd-age"));
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "2025-01" } });
  app.rerender(tree("icd-age", false)); app.rerender(tree("icd-age"));
  expect(screen.getByLabelText("From")).toHaveValue("2025-01");
  expect(screen.queryByText(/Một số lựa chọn đã lưu/)).toBeNull();
});

it.each(pages)("%s ignores legacy November 2026 filters before making its initial API requests", async page => {
  for (const name of pages) localStorage.setItem(screenStorageKey(7, name), JSON.stringify({ version: 1, values: {
    period: "2026-11", from: "2026-11", to: "2026-11", year: "2026", selection: { from: "2026-11", codes: ["G01*"] },
  } }));
  localStorage.setItem(accountThemeKey(7), "midnight");
  localStorage.setItem("unrelated-setting", "keep");
  const calls = backend();
  const app = mount(page + "&icd=G01*&icd_from=2026-11&icd_year=2026&keep=yes");
  await waitFor(() => { expect(document.querySelector(".mc-workspace")).not.toBeNull(); expect(screen.queryByText("Đang mở trang…")).toBeNull(); });
  if (page.startsWith("icd-")) {
    await screen.findByTestId("icd-total");
    expect(screen.getByLabelText("Số bệnh hiển thị")).toHaveValue("5");
    expect(screen.getByLabelText("Số bệnh hiển thị")).toBeEnabled();
    expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
    expect(screen.getByLabelText("Đến kỳ")).toHaveTextContent("Tất cả kỳ");
  } else await waitFor(() => expect(calls.mock.calls.some(([url]) => /\/api\/(dashboard|areas)\//.test(String(url)))).toBe(true));
  expect(calls.mock.calls.some(([url]) => String(url).includes("2026-11"))).toBe(false);
  for (const name of pages) expect(localStorage.getItem(screenStorageKey(7, name))).toBeNull();
  expect(localStorage.getItem("unrelated-setting")).toBe("keep");
  expect(localStorage.getItem(accountThemeKey(7))).toBe("midnight");
  expect(document.querySelector(".mc-workspace")).toHaveAttribute("data-admin-theme", "midnight");
  expect(location.search).not.toMatch(/(?:\?|&)icd(?:_|=)/);
  expect(location.search).toContain("keep=yes");
  if (page.startsWith("icd-")) {
    app.unmount(); calls.mockClear(); render(<ManagementApplication />);
    await screen.findByTestId("icd-total");
    expect(screen.getByLabelText("Số bệnh hiển thị")).toHaveValue("5");
    expect(screen.getByLabelText("Số bệnh hiển thị")).toBeEnabled();
    expect(calls.mock.calls.some(([url]) => String(url).includes("2026-11"))).toBe(false);
  }
});
