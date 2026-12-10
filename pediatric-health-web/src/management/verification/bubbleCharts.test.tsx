import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { packCircles } from "../interface/circlePacking";
import { Plot, categoryColor } from "../interface/Plot";
import { DiseaseChart, prepareDiseaseChart } from "../analytics/diseases/DiseaseChart";
import { provinceMatrix } from "../analytics/diseases/DiseaseProvinceMatrix";
import { AnalyticsFilterScope, ScreenStateScope } from "../state/screenState";
import { icdResult } from "./diseaseScenario";
import { backend, mount, prepareDom } from "./backendScenario";
import { gateway } from "../network/client";

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); gateway.identify(null); });

it("circle packing preserves area ratios, bounds, separation and deterministic placement", () => {
  const source = Array.from({ length: 100 }, (_, i) => ({ id: String(i), value: (i + 1) ** 2 }));
  const before = structuredClone(source), circles = packCircles(source), byId = new Map(circles.map(c => [c.id, c]));
  expect(circles).toHaveLength(100);
  expect(packCircles([...source].reverse())).toEqual(circles);
  expect(byId.get("99")!.r ** 2 / byId.get("49")!.r ** 2).toBeCloseTo(4, 9);
  for (const a of circles) {
    expect(a.x - a.r).toBeGreaterThanOrEqual(9.999); expect(a.x + a.r).toBeLessThanOrEqual(590.001);
    expect(a.y - a.r).toBeGreaterThanOrEqual(9.999); expect(a.y + a.r).toBeLessThanOrEqual(430.001);
    for (const b of circles) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r - 1e-6);
  }
  expect(packCircles([{ id: "zero", value: 0 }, { id: "missing", value: NaN }])).toEqual([]);
  expect(source).toEqual(before);
});

const bubbleRecords = Array.from({ length: 20 }, (_, i) => ({ label: `Nhóm ${i + 1}`, case_count: i + 1 }));
function Distribution() { return <Plot title="Phân bố" stateKey="bubbles" mode="packed-bubble" records={bubbleRecords} scopeLabel="Mùa mưa · Các nhóm đang hiển thị"
  dimensions={[{ key: "case_count", label: "Lượt bệnh viện" }]} allowedModes={["packed-bubble", "treemap"]} />; }

it("packed bubbles retain Top 20, expose full scope and own denominator on focus/click", () => {
  render(<Distribution />);
  const figure = screen.getByRole("figure", { name: "Phân bố" });
  expect(figure.querySelectorAll("circle")).toHaveLength(20);
  const circle = within(figure).getAllByRole("button", { name: /Nhóm 20 · 20 lượt · 9,5% · Mùa mưa/ })[0];
  fireEvent.focus(circle);
  expect(circle).toHaveAttribute("data-active", "true");
  expect(figure.querySelector(".mc-bubble-detail")).toHaveTextContent("Tổng các nhóm hiển thị: 210");
  expect(figure.querySelectorAll("tbody tr")).toHaveLength(20);
  fireEvent.keyDown(circle, { key: "Enter" });
  expect(figure.querySelector(".mc-bubble-detail")).toHaveTextContent("Nhóm 20");
});

it("expanded bubbles and Treemap use all observations; search only filters the detail table", async () => {
  render(<Distribution />);
  fireEvent.click(screen.getByRole("button", { name: "Phóng to · Phân bố" }));
  const dialog = screen.getByRole("dialog");
  expect(dialog.querySelectorAll("circle")).toHaveLength(20);
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Tìm trong bảng dữ liệu" }), { target: { value: "Nhóm 20" } });
  expect(dialog.querySelectorAll("circle")).toHaveLength(20);
  expect(within(dialog).queryByRole("combobox", { name: "Số nhóm trên biểu đồ" })).toBeNull();
  fireEvent.change(within(dialog).getByRole("combobox", { name: "Kiểu biểu đồ" }), { target: { value: "treemap" } });
  await waitFor(() => expect(dialog.querySelectorAll(".recharts-treemap-depth-1")).toHaveLength(20));
  fireEvent.click(within(dialog).getByRole("button", { name: /Xem số liệu/ }));
  expect(within(dialog).getByRole("table", { name: "Dữ liệu biểu đồ" })).toHaveTextContent("Nhóm 20");
  expect(within(dialog).getByRole("button", { name: /CSV/ })).toBeEnabled();
});

it("missing values are not zero or a complete denominator; zero has no circle area", () => {
  const records = [{ label: "Có lượt", n: 5 }, { label: "Chưa ghi nhận", n: null }, { label: "Không lượt", n: 0 }];
  const { rerender } = render(<Plot title="Thiếu dữ liệu" mode="packed-bubble" records={records} dimensions={[{ key: "n", label: "Lượt" }]} />);
  expect(document.querySelectorAll("circle")).toHaveLength(1);
  expect(screen.getByRole("row", { name: "Chưa ghi nhận —" })).toBeInTheDocument();
  expect(screen.getByRole("row", { name: "Không lượt 0" })).toBeInTheDocument();
  fireEvent.focus(screen.getAllByRole("button", { name: /Có lượt · 5 lượt · —/ })[0]);
  expect(document.querySelector(".mc-bubble-detail")).toHaveTextContent("Chưa đủ dữ liệu");
  rerender(<Plot title="Thiếu dữ liệu" mode="packed-bubble" records={[{ label: "Invalid", n: -1 }]} dimensions={[{ key: "n", label: "Lượt" }]} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Số lượt chưa hợp lệ");
});

it("bubble colors remain tied to labels rather than order", () => {
  const colors = bubbleRecords.map(r => categoryColor(r.label));
  expect([...bubbleRecords].reverse().map(r => categoryColor(r.label)).reverse()).toEqual(colors);
});

it("province matrix retains 63 provinces, unknown, variants and exact ICDs with one area scale", () => {
  const data = icdResult("areas", ["G01", "G01*", "A17.0†"]);
  data.rows = Array.from({ length: 63 }, (_, i) => ({ icd_code: "G01", category: String(i + 1).padStart(2, "0"), area_name: `Tỉnh ${i + 1}`, encounters: i + 1 }));
  data.rows.push({ icd_code: "G01", category: "01", area_name: "Tên tỉnh khác", encounters: 5 }, { icd_code: "G01", category: null, encounters: 7 },
    { icd_code: "G01*", category: "01", area_name: "Tỉnh 1", encounters: 4 }, { icd_code: "A17.0†", category: "02", area_name: "Tỉnh 2", encounters: 1 });
  data.diseases[0].encounters = 2028; data.diseases[1].encounters = 4; data.diseases[2].encounters = 1;
  const before = structuredClone(data), { series } = prepareDiseaseChart(data, "Chưa xác định"), matrix = provinceMatrix(data, series, "Chưa xác định");
  expect(matrix.valid).toBe(true); expect(matrix.provinces).toHaveLength(64);
  expect(matrix.provinces.reduce((n, p) => n + p.total, 0)).toBe(2033);
  render(<DiseaseChart data={data} title="Địa phương" />);
  const figure = screen.getByRole("figure", { name: "Ma trận mã ICD và địa phương" });
  expect(figure.querySelectorAll("tbody tr")).toHaveLength(64);
  expect(figure.querySelectorAll("circle")).toHaveLength(66);
  expect(within(figure).getByRole("columnheader", { name: /G01\*/ })).toBeVisible();
  expect(within(figure).getByRole("columnheader", { name: /A17.0†/ })).toBeVisible();
  const button = within(figure).getByRole("button", { name: /G01 ·.*Chưa xác định · 7 lượt/ });
  fireEvent.focus(button);
  expect(figure.querySelector(".mc-partition-detail")).toHaveTextContent("0,3% · trong 2.028");
  const four = within(figure).getByRole("button", { name: /G01\* ·.*4 lượt/ }).querySelector("circle")!;
  const one = within(figure).getByRole("button", { name: /A17.0† ·.*1 lượt/ }).querySelector("circle")!;
  expect(Number(four.getAttribute("r")) ** 2 / Number(one.getAttribute("r")) ** 2).toBeCloseTo(4, 8);
  expect(screen.getByTitle("Tỉnh 1; Tên tỉnh khác")).toBeVisible();
  expect(data).toEqual(before);
});

it("matrix distinguishes absent combinations from recorded zero, and blocks invalid totals", () => {
  const data = icdResult("areas", ["G01", "G01*"]);
  data.rows = [{ icd_code: "G01", category: "01", encounters: 2 }, { icd_code: "G01*", category: "02", encounters: 0 }];
  data.diseases[1].encounters = 0;
  const { rerender } = render(<DiseaseChart data={data} title="Ma trận" />);
  expect(screen.getAllByLabelText(/Không có dòng ghi nhận/)).toHaveLength(2);
  expect(screen.getByRole("button", { name: /G01\* ·.*0 lượt/ }).querySelector("circle")).toHaveAttribute("r", "0");
  const bad = structuredClone(data); bad.rows[0].encounters = -1;
  rerender(<DiseaseChart data={bad} title="Ma trận" />);
  expect(screen.getByRole("alert")).toBeVisible();
});

it("area chart choice uses RAM across screen remounts, resets with the application/account, and calls no API", () => {
  const calls = vi.fn(); vi.stubGlobal("fetch", calls);
  const data = icdResult("areas"), chart = <DiseaseChart data={data} title="Khu vực" />;
  function App({ visible = true, userId = 7 }: { visible?: boolean; userId?: number }) { return <AnalyticsFilterScope userId={userId}>{visible && <ScreenStateScope key="icd-areas" userId={userId} screen="icd-areas">{chart}</ScreenStateScope>}</AnalyticsFilterScope>; }
  const first = render(<App />);
  const choice = () => screen.getByRole("combobox", { name: "Kiểu biểu đồ khu vực" });
  expect(choice()).toHaveValue("bubble-matrix");
  fireEvent.change(choice(), { target: { value: "treemap" } });
  first.rerender(<App visible={false} />); first.rerender(<App />);
  expect(choice()).toHaveValue("treemap");
  first.rerender(<App userId={8} />); expect(choice()).toHaveValue("bubble-matrix");
  first.unmount(); render(<App />); expect(choice()).toHaveValue("bubble-matrix");
  expect(calls).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

it("area Bubble Matrix and optional Treemap switch without refetching; reset restores the default", async () => {
  const calls = backend(); mount("icd-areas");
  await screen.findByTestId("icd-total");
  const choose = screen.getByRole("combobox", { name: "Kiểu biểu đồ khu vực" });
  const count = calls.mock.calls.length;
  expect(document.querySelector('[data-chart-kind="bubble-matrix"]')).not.toBeNull();
  fireEvent.change(choose, { target: { value: "treemap" } });
  await waitFor(() => expect(document.querySelector(".mc-province-tile")).not.toBeNull());
  fireEvent.change(choose, { target: { value: "horizontal" } });
  const bars = document.querySelectorAll('[data-chart-kind="province-bars"]');
  expect(bars).not.toHaveLength(0);
  expect(bars[0].querySelectorAll(".mc-province-bar-track").length).toBeGreaterThan(0);
  expect(calls.mock.calls.length).toBe(count);
  fireEvent.click(screen.getByRole("button", { name: "Đặt lại mặc định" }));
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Kiểu biểu đồ khu vực" })).toHaveValue("bubble-matrix"));
});
