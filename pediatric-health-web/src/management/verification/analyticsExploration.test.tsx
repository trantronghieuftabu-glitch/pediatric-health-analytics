import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { csvContent } from "../interface/RecordGrid";
import { backend, mount, prepareDom, response, selectIcdCodes } from "./backendScenario";

beforeEach(prepareDom);
beforeAll(async () => { await Promise.all([import("../analytics/AgeStudy"), import("../analytics/diseases/DiseaseStudy")]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const rows = Array.from({ length: 21 }, (_, index) => ({
  entity: `g:NhÃ³m ${index + 1}`, disease_group: `NhÃ³m ${index + 1}`, case_count: 21 - index, share: 0.5,
}));
const payload = (items: object[], offset = 0, total = rows.length) => ({ items, offset, total,
  scope_count: rows.length, scope_cases: 231, observed_periods: [], details: [] });
const open = async () => { const toggle = await waitFor(() => { const element = document.querySelector<HTMLButtonElement>(".mc-explore-data .mc-chart-data-toggle"); if (!element) throw new Error("data toggle not mounted"); return element; }); fireEvent.click(toggle); };

it("loads on demand, pages and exports every matching row, and returns to the same search and row", async () => {
  const calls = backend(url => {
    if (url.pathname !== "/api/analytics/explore/groups/age") return;
    const search = url.searchParams.get("search");
    if (url.searchParams.has("entity")) return response({ ...payload([]), details: [{ category: "1-5 tuá»•i", period: "2025-04", case_count: 1 }] });
    const result = search ? rows.filter(row => row.disease_group.includes(search)) : rows;
    const start = Number(url.searchParams.get("offset") || 0);
    return response(payload(url.searchParams.has("export_all") ? result : result.slice(start, start + 20), start, result.length));
  });
  mount("age-analysis");
  const toggle = await waitFor(() => { const element = document.querySelector<HTMLButtonElement>(".mc-explore-data .mc-chart-data-toggle"); if (!element) throw new Error("data toggle not mounted"); return element; });
  const requests = () => calls.mock.calls.filter(([url]) => String(url).startsWith("/api/analytics/explore/"));
  expect(requests()).toHaveLength(0);
  fireEvent.click(toggle);
  const mainTable = await waitFor(() => { const element = document.querySelector<HTMLTableElement>(".mc-explore-data table"); if (!element) throw new Error("exploration table not mounted"); return element; }); expect(mainTable).toBeVisible();
  const mainActions = document.querySelector(".mc-explore-data .mc-record-tools .mc-record-actions") as HTMLElement;
  expect(within(mainActions).getAllByRole("button").map(button => button.textContent)).toEqual(["CSV", "PDF", "Tải lại bảng"]);
  const search = document.querySelector<HTMLInputElement>(".mc-explore-data .mc-record-tools input")!;
  fireEvent.change(search, { target: { value: "Nh" } });
  await waitFor(() => expect(requests().some(([url]) => String(url).includes("search=Nh"))).toBe(true));
  const grid = within(document.querySelector(".mc-explore-data .mc-pagination") as HTMLElement);
  fireEvent.click(grid.getByRole("button", { name: "Trang sau" }));
  const secondPage = await screen.findByRole("cell", { name: "NhÃ³m 21" });
  fireEvent.click(within(secondPage.closest("tr")!).getByRole("button", { name: /Xem phân tích/ }));
  const detailTable = await waitFor(() => { const element = document.querySelector<HTMLTableElement>(".mc-explore-focus table"); if (!element) throw new Error("detail table not mounted"); return element; }); expect(detailTable).toBeVisible();
  const detailActions = document.querySelector(".mc-explore-focus .mc-record-tools .mc-record-actions") as HTMLElement;
  expect(within(detailActions).getAllByRole("button").map(button => button.textContent)).toEqual(["CSV", "PDF"]);
  fireEvent.click(document.querySelector<HTMLButtonElement>("[data-dialog-close]")!);
  expect(search).toHaveValue("Nh");
  expect(screen.getByRole("cell", { name: "NhÃ³m 21" })).toBeVisible();
  const table = document.querySelector(".mc-explore-data table")!;
  let file: Blob | undefined;
  const standard = URL;
  vi.stubGlobal("URL", class extends standard {
    static createObjectURL(data: Blob) { file = data; return "blob:exploration"; }
    static revokeObjectURL() {}
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  fireEvent.click(within(table.closest(".mc-records") as HTMLElement).getByRole("button", { name: "CSV" }));
  await waitFor(() => expect(file).toBeDefined());
  const content = await new Promise<string>(resolve => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(file!);
  });
  expect(content.split("\r\n")).toHaveLength(22);
  expect(requests().some(([url]) => String(url).includes("export_all=true") && !String(url).includes("offset="))).toBe(true);
});

it("labels a manually selected ICD scope and waits for an explicit switch before requesting all codes", async () => {
  const calls = backend(url => url.pathname === "/api/analytics/explore/icd/seasonal" ? response(payload([])) : undefined);
  mount("icd-seasonal");
  await selectIcdCodes(["G01*"]);
  await open();
  const scope = document.querySelector<HTMLSelectElement>(".mc-explore-data .mc-record-tools select")!;
  expect(scope).toHaveValue("selected");
  const exploration = () => calls.mock.calls.map(([url]) => new URL(String(url), "http://localhost"))
    .filter(url => url.pathname === "/api/analytics/explore/icd/seasonal");
  await waitFor(() => expect(exploration().at(-1)?.searchParams.getAll("codes")).toEqual(["G01*"]));
  fireEvent.change(scope, { target: { value: "all" } });
  await waitFor(() => expect(exploration().at(-1)?.searchParams.has("codes")).toBe(false));
  expect(screen.getByLabelText("Số bệnh hiển thị")).toBeDisabled();
});

it("exports formula-like text safely while preserving numeric negative differences", () => {
  const result = csvContent([{ a: "  =1+1", b: -3, c: "\t@function", d: "ï¼‹foo" }], ["a", "b", "c", "d"]);
  expect(result).toContain(`"'  =1+1","-3","'\t@function","'ï¼‹foo"`);
});

it("discards delayed table rows and export when search changes before the previous reply", async () => {
  let finishOldTable: ((value: Response) => void) | undefined;
  let finishExport: ((value: Response) => void) | undefined;
  const row = (name: string) => ({ entity: "g:" + name, disease_group: name, case_count: 4, share: 4 });
  const calls = backend(url => {
    if (url.pathname !== "/api/analytics/explore/groups/age") return;
    if (url.searchParams.has("export_all")) return new Promise(resolve => { finishExport = resolve; });
    const search = url.searchParams.get("search");
    if (search === "Earlier") return new Promise(resolve => { finishOldTable = resolve; });
    return response(payload([row(search === "Later" ? "Current row" : "Initial row")], 0, 1));
  });
  mount("age-analysis");
  await open();
  const cell = await screen.findByRole("cell", { name: "Initial row" });
  const search = document.querySelector<HTMLInputElement>(".mc-explore-data .mc-record-tools input")!;
  const standard = URL;
  vi.stubGlobal("URL", class extends standard {
    static createObjectURL() { return "blob:delayed-export"; }
    static revokeObjectURL() {}
  });
  const anchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  fireEvent.click(within(cell.closest(".mc-records") as HTMLElement).getByRole("button", { name: "CSV" }));
  await waitFor(() => expect(finishExport).toBeDefined());
  fireEvent.change(search, { target: { value: "Earlier" } });
  await act(async () => finishExport!(response(payload([row("Old export")], 0, 1))));
  expect(anchor).not.toHaveBeenCalled();
  await waitFor(() => expect(finishOldTable).toBeDefined());
  fireEvent.change(search, { target: { value: "Later" } });
  await screen.findByRole("cell", { name: "Current row" });
  await act(async () => finishOldTable!(response(payload([row("Delayed row")], 0, 1))));
  expect(screen.queryByRole("cell", { name: "Delayed row" })).toBeNull();
  expect(screen.getByRole("cell", { name: "Current row" })).toBeVisible();
  expect(calls.mock.calls.some(([url]) => String(url).includes("search=Later"))).toBe(true);
});
