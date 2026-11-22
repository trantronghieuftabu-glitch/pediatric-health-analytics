import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AnnualEncounters, annualCoverage, completeYearColor, partialYearColor, YearCoverageTooltip } from "../dashboard/AnnualEncounters";
import { backend, mount, prepareDom, response } from "./backendScenario";

beforeEach(prepareDom);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("uses observed month counts, not the identity of the year, without changing totals", () => {
  const rows = [
    { year: 2023, case_count: 1234, month_count: 12 },
    { year: 2024, case_count: 0, month_count: 12 },
    { year: 2025, case_count: 800, month_count: 8 },
  ];
  const before = JSON.stringify(rows);
  const data = annualCoverage(rows, [{ period: "2025-01", case_count: 2 }]);
  expect(data.map((row) => row.complete)).toEqual([true, true, false]);
  expect(data.map((row) => row.observedMonths)).toEqual([12, 12, 8]);
  expect(data.map((row) => row.case_count)).toEqual([1234, 0, 800]);
  expect(JSON.stringify(rows)).toBe(before);
});

it("falls back to unique actual months, including observed zero, rather than counting disease rows", () => {
  const monthly = Array.from({ length: 12 }, (_, index) => ({ period: `2024-${String(index + 1).padStart(2, "0")}`, case_count: index }));
  const duplicate = [...monthly, ...monthly, { period: "2024-13", case_count: 10 }, { period: "2023-01", case_count: 9 }];
  expect(annualCoverage([{ year: 2024, case_count: 66 }], duplicate)[0]).toMatchObject({ observedMonths: 12, complete: true });
  expect(annualCoverage([{ year: 2024, case_count: 55 }], monthly.slice(0, 11))[0]).toMatchObject({ observedMonths: 11, complete: false });
});

it("uses supplied month lists or the completeness flag when counts are absent, and never assumes an unknown year is complete", () => {
  expect(annualCoverage([{ year: 2024, months: [1, 1, 2, 8, 13] }], [])[0]).toMatchObject({ observedMonths: 3, complete: false });
  expect(annualCoverage([{ year: 2024, is_complete_year: true }], [])[0]).toMatchObject({ observedMonths: 12, complete: true });
  expect(annualCoverage([{ year: 2024 }], [])[0]).toMatchObject({ observedMonths: undefined, complete: false });
});

it("renders two semantic colors and a clear coverage legend, including the real bar tooltip", async () => {
  render(<div className="mc-app"><AnnualEncounters years={[
    { year: 2023, case_count: 1234, month_count: 12 },
    { year: 2024, case_count: 2200, month_count: 12 },
    { year: 2025, case_count: 800, month_count: 8 },
  ]} monthly={[]} /></div>);
  const chart = screen.getByRole("figure", { name: "Lượt bệnh viện theo năm" });
  await waitFor(() => expect(chart.querySelectorAll(".recharts-bar-rectangle path")).toHaveLength(3));
  expect([...chart.querySelectorAll(".recharts-bar-rectangle path")].map((bar) => bar.getAttribute("fill"))).toEqual([completeYearColor, completeYearColor, partialYearColor]);
  const legend = within(screen.getByRole("list", { name: "Trạng thái dữ liệu theo năm" }));
  expect(legend.getByText("Đủ 12 tháng")).toBeVisible();
  expect(legend.getByText("Chưa đủ 12 tháng")).toBeVisible();
  fireEvent.mouseEnter(chart.querySelectorAll(".recharts-bar-rectangle")[2]);
  expect(await screen.findByText("8/12 tháng")).toBeVisible();
  const tooltip = screen.getByText("Năm 2025").parentElement!;
  expect(tooltip).toHaveTextContent("Tổng lượt800");
  expect(tooltip).toHaveTextContent("Trạng thái dữ liệuChưa đủ 12 tháng");
});

it("formats tooltip year, total and completeness without making a missing total zero", () => {
  const data = annualCoverage([{ year: 2024, case_count: null, month_count: 12 }], []);
  render(<div className="mc-app"><YearCoverageTooltip active payload={[{ payload: data[0] }]} /></div>);
  expect(screen.getByText("Năm 2024")).toBeVisible();
  expect(screen.getByText("—")).toBeVisible();
  expect(screen.getByText("Đủ 12 tháng")).toBeVisible();
  expect(screen.getByText("12/12 tháng")).toBeVisible();
});

it("Dashboard keeps its annual view toggle and does not refetch when switching to line", async () => {
  const requests = backend((url) => url.pathname === "/api/dashboard/cases-by-year" ? response([
    { year: 2024, case_count: 1234, month_count: 12 }, { year: 2025, case_count: 800, month_count: 8 },
  ]) : undefined);
  mount();
  const select = await screen.findByLabelText("Kiểu biểu đồ · Lượt bệnh viện theo năm");
  const chart = screen.getByRole("figure", { name: "Lượt bệnh viện theo năm" });
  await waitFor(() => expect(chart.querySelectorAll(".recharts-bar-rectangle path")).toHaveLength(2));
  const count = requests.mock.calls.length;
  fireEvent.change(select, { target: { value: "line" } });
  await waitFor(() => expect(chart.querySelector(".recharts-line")).not.toBeNull());
  expect(requests.mock.calls.length).toBe(count);
  await waitFor(() => expect([...chart.querySelectorAll(".recharts-line-dots circle")].map((dot) => dot.getAttribute("fill"))).toEqual([completeYearColor, partialYearColor]));
});
