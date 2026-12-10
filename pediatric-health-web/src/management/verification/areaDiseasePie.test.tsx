import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { AreaDiseasePie, areaDiseaseComposition } from "../analytics/AreaDiseasePie";
import { DonutTooltip } from "../interface/Donut";
import { backend, mount, prepareDom, response } from "./backendScenario";
import { openChartData } from "./chartDetailsScenario";

beforeAll(async () => { await import("../analytics/AreaStudy"); });
beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("retains exact counts, computes shares within the returned groups and never mutates source rows", () => {
  const source = [{ disease_group: "B", case_count: 3 }, { disease_group: "A", case_count: 9 }];
  const snapshot = JSON.stringify(source), model = areaDiseaseComposition(source)!;
  expect(model.total).toBe(12);
  expect(model.details.map(row => [row.label, row.case_count, row.percentage])).toEqual([["A", 9, 75], ["B", 3, 25]]);
  expect(JSON.stringify(source)).toBe(snapshot);
});

it("preserves every supplied group and its contribution to the total", () => {
  const source = Array.from({ length: 20 }, (_, index) => ({ disease_group: `Group ${index}`, case_count: index + 1 }));
  const model = areaDiseaseComposition(source)!;
  expect(model.details).toHaveLength(20);
  expect(model.details.reduce((sum, row) => sum + row.case_count, 0)).toBe(210);
  expect(model.details.reduce((sum, row) => sum + row.percentage, 0)).toBeCloseTo(100);
});

it("rejects invalid counts and does not fabricate a donut for empty or zero counts", () => {
  expect(areaDiseaseComposition([{ case_count: -1 }])).toBeNull();
  expect(areaDiseaseComposition([{ case_count: NaN }])).toBeNull();
  expect(areaDiseaseComposition([{ case_count: "12" }])).toBeNull();
  expect(areaDiseaseComposition([])!.details).toEqual([]);
  render(<AreaDiseasePie records={[{ disease_group: "Zero", case_count: 0 }]} />);
  expect(screen.getByText("Chưa có lượt bệnh để tính tỷ trọng.")).toBeVisible();
  expect(screen.queryByRole("figure")).toBeNull();
});

it("tooltip shows the complete disease name, count and percentage", () => {
  const label = "Tên nhóm bệnh rất dài vẫn phải hiển thị đầy đủ trong tooltip";
  render(<DonutTooltip slice={{ label, case_count: 9, share: 75, fill: "#087f5b" }} field="case_count" formatLabel={String} />);
  expect(screen.getByText(label)).toBeVisible();
  expect(screen.getByText("Số lượt")).toBeVisible();
  expect(screen.getByText("9")).toBeVisible();
  expect(screen.getByText("75%")).toBeVisible();
});

it("opens with a donut, keeps the locality chart first and offers regional composition views", async () => {
  const requests = backend(url => url.pathname === "/api/areas/disease-summary" ? response([
    { disease_group: "Group A", case_count: 9 }, { disease_group: "Group B", case_count: 3 },
  ]) : undefined);
  mount("areas");
  const pie = await screen.findByRole("figure", { name: "Nhóm bệnh nổi bật theo địa phương" });
  expect(pie).toHaveAttribute("aria-roledescription", "Biểu đồ donut");
  await waitFor(() => expect(pie.querySelectorAll(".recharts-pie-sector")).toHaveLength(2));
  expect(pie.querySelector(".recharts-bar")).toBeNull();
  const grid = pie.closest(".mc-area-scope-content")!;
  expect(grid.children[0]).toHaveTextContent("Lượt bệnh viện theo địa phương");
  expect(grid.children[1]).toHaveTextContent("Nhóm bệnh nổi bật");
  expect(screen.getByLabelText("Kiểu biểu đồ · Xếp hạng địa phương")).toBeVisible();
  expect(screen.getByLabelText("Kiểu biểu đồ · Nhóm bệnh nổi bật theo địa phương")).toHaveValue("donut");
  const legend = screen.getByRole("list", { name: "Nhóm bệnh nổi bật theo địa phương" });
  expect(within(legend).getByText("Group A")).toBeVisible();
  expect(within(legend).getByText("9 lượt")).toBeVisible();
  await openChartData("Nhóm bệnh nổi bật theo địa phương");
  const table = screen.getByRole("table", { name: "Nhóm bệnh nổi bật theo địa phương" });
  const groupRow = within(table).getByRole("row", { name: /Group A/ });
  expect(within(groupRow).getByRole("cell", { name: "75%" })).toBeVisible();
  expect(requests.mock.calls.every(([, request]) => request.method === "GET")).toBe(true);
});

it("draws a donut with separated, proportional slices and keeps real values in the hover tooltip", async () => {
  render(<AreaDiseasePie records={[
    { disease_group: "Group A", case_count: 9 },
    { disease_group: "Group B", case_count: 6 },
    { disease_group: "Group C", case_count: 3 },
  ]} />);
  const figure = screen.getByRole("figure");
  const paths = [...figure.querySelectorAll("path.recharts-sector")];
  expect(paths).toHaveLength(3);
  const svg = figure.querySelector("svg.recharts-surface")!;
  const cx = Number(svg.getAttribute("width")) / 2, cy = Number(svg.getAttribute("height")) / 2;
  const geometry = paths.map(path => {
    // Read both arcs of the rendered SVG to verify the hole, sweep and inter-slice gaps.
    const values = path.getAttribute("d")!.match(/-?\d*\.?\d+(?:e[+-]?\d+)?/gi)!.map(Number);
    const [sx, sy, radius, , , , , ex, ey, , , innerRadius] = values;
    expect(innerRadius).toBeGreaterThan(0);
    expect(innerRadius).toBeLessThan(radius);
    const angle = Math.acos(((sx - cx) * (ex - cx) + (sy - cy) * (ey - cy)) / radius ** 2) * 180 / Math.PI;
    const start = Math.atan2(sy - cy, sx - cx) * 180 / Math.PI;
    const end = Math.atan2(ey - cy, ex - cx) * 180 / Math.PI;
    return { radius, angle, start, end };
  });
  expect(geometry.every(slice => slice.radius === geometry[0].radius)).toBe(true);
  expect(geometry[0].angle / geometry[2].angle).toBeCloseTo(3);
  expect(geometry[1].angle / geometry[2].angle).toBeCloseTo(2);
  for (let index = 0; index < geometry.length; index++) {
    const next = geometry[(index + 1) % geometry.length];
    expect((next.start - geometry[index].end + 360) % 360).toBeCloseTo(3);
  }
  fireEvent.mouseEnter(paths[0].closest(".recharts-pie-sector")!);
  const tooltip = await screen.findByRole("tooltip");
  expect(within(tooltip).getByText("50%")).toBeVisible();
  expect(within(tooltip).getByText("Group A")).toBeVisible();
  expect(within(tooltip).getByText("9")).toBeVisible();
  expect(figure).not.toContainElement(tooltip);
  fireEvent.mouseLeave(paths[0].closest(".recharts-pie-sector")!);
  await waitFor(() => expect(figure.querySelector(".recharts-tooltip-wrapper")).not.toBeVisible());
});

it.each([240, 640])("fits the donut inside a %ipx chart container, including a single group", async width => {
  vi.stubGlobal("ResizeObserver", class {
    constructor(private notify: ResizeObserverCallback) {}
    observe(element: Element) {
      this.notify([{ target: element, contentRect: { width, height: 300 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    unobserve() {}
    disconnect() {}
  });
  render(<AreaDiseasePie records={[{ disease_group: "Single group", case_count: 12 }]} />);
  const figure = screen.getByRole("figure");
  const svg = figure.querySelector("svg.recharts-surface")!;
  expect(svg).toHaveAttribute("width", String(width));
  const path = figure.querySelector("path.recharts-sector")!;
  const values = path.getAttribute("d")!.match(/-?\d*\.?\d+(?:e[+-]?\d+)?/gi)!.map(Number);
  const [, , radius, , , , , , , , , innerRadius] = values;
  const cx = width / 2, cy = 150;
  expect(values.every(Number.isFinite)).toBe(true);
  expect(innerRadius).toBeGreaterThan(0);
  expect(innerRadius).toBeLessThan(radius);
  expect(cx - radius).toBeGreaterThanOrEqual(0);
  expect(cx + radius).toBeLessThanOrEqual(width);
  expect(cy - radius).toBeGreaterThanOrEqual(0);
  expect(cy + radius).toBeLessThanOrEqual(300);
  fireEvent.mouseEnter(path.closest(".recharts-pie-sector")!);
  expect(within(await screen.findByRole("tooltip")).getByText("100%")).toBeVisible();
});

it.each([5, 8, 10])("renders every Top %i group and matches the slice, legend and tooltip colors", async count => {
  render(<AreaDiseasePie records={Array.from({ length: count }, (_, index) => ({ disease_group: `Group ${index}`, case_count: 10 }))} />);
  const figure = screen.getByRole("figure");
  const paths = [...figure.querySelectorAll("path.recharts-sector")];
  expect(paths).toHaveLength(count);
  const colors = paths.map(path => path.getAttribute("fill"));
  expect(new Set(colors).size).toBe(count);
  const legend = screen.getByRole("list", { name: "Nhóm bệnh nổi bật theo địa phương" });
  expect(within(legend).getAllByRole("listitem")).toHaveLength(count);
  const label = `Group ${count - 1}`;
  expect(within(legend).getByText(label)).toBeVisible();
  expect(legend).not.toHaveTextContent("Khác");
  const swatch = document.createElement("i");
  swatch.style.background = colors[count - 1]!;
  expect(within(legend).getByText(label).parentElement!.querySelector("i")?.style.background).toBe(swatch.style.background);
  fireEvent.mouseEnter(paths[count - 1].closest(".recharts-pie-sector")!);
  const tooltip = await screen.findByRole("tooltip");
  expect(within(tooltip).getByText(label)).toBeVisible();
  expect(within(tooltip).getByText("10")).toBeVisible();
  expect(tooltip.querySelector("i")?.style.background).toBe(swatch.style.background);
});

it("province filters update both charts while Top applies only to groups", async () => {
  const requests = backend(url => {
    if (url.pathname === "/api/areas/disease-summary") return response([{ disease_group: url.searchParams.get("province_code") === "79" ? "Only selected province" : "National group", case_count: 12 }]);
    if (url.pathname === "/api/areas/case-summary") return response([{ area_name: url.searchParams.get("province_code") === "79" ? "Selected locality" : "All localities", case_count: 12 }]);
  });
  mount("areas");
  await screen.findByRole("figure", { name: "Nhóm bệnh nổi bật theo địa phương" });
  fireEvent.click(screen.getByRole("button", { name: "Tỉnh/thành phố Toàn bộ dữ liệu" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Thành phố Hồ Chí Minh" }));
  fireEvent.click(screen.getByRole("button", { name: "Xong" }));
  await waitFor(() => expect(screen.getAllByText("Only selected province").length).toBeGreaterThan(0));
  expect(screen.queryByText("National group")).toBeNull();
  expect(screen.getAllByText("Selected locality").length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText("Số nhóm hiển thị"), { target: { value: "5" } });
  for (const [path, limit] of [["case-summary", "200"], ["disease-summary", "5"], ["local-risks", "5"]]) {
    await waitFor(() => expect(requests.mock.calls.some(([value]) => {
      const url = new URL(String(value), "http://localhost");
      return url.pathname === "/api/areas/" + path && url.searchParams.get("province_code") === "79" && url.searchParams.get("limit") === limit;
    })).toBe(true));
  }
});
