import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backend, mount, prepareDom } from "./backendScenario";

const route = vi.hoisted(() => {
  let release!: () => void, loaded!: () => void;
  return { gate:new Promise<void>(resolve => { release=resolve; }),
    ready:new Promise<void>(resolve => { loaded=resolve; }),
    release:() => release(), loaded:() => loaded() };
});
vi.mock("../analytics/diseases/DiseaseStudy",async () => {
  await route.gate;
  const actual=await vi.importActual("../analytics/diseases/DiseaseStudy");
  route.loaded();return actual;
});
beforeEach(prepareDom);
afterEach(() => { route.release();cleanup();vi.restoreAllMocks();vi.unstubAllGlobals(); });

it("a cold lazy route can exhaust KPI waiting before any analytics API runs; route readiness is independent of request readiness",async () => {
  const calls=backend();mount("icd-seasonal");
  await screen.findByText("Đang mở trang…");
  // Controlled reproduction of the old failure: a KPI cannot exist while the
  // route is suspended. No timeout override or delay is added to production.
  await expect(screen.findByTestId("icd-total")).rejects.toThrow();
  expect(calls.mock.calls.some(([url]) => String(url).includes("/api/analytics/diseases/seasonal"))).toBe(false);
  await act(async () => { route.release();await route.ready; });
  expect(await screen.findByTestId("icd-total")).toHaveTextContent("10");
  expect(screen.queryByText("Đang mở trang…")).toBeNull();
  expect(screen.getByLabelText("Từ kỳ")).toHaveTextContent("Tất cả kỳ");
  expect(screen.getByLabelText("Đến kỳ")).toHaveTextContent("Tất cả kỳ");
});
