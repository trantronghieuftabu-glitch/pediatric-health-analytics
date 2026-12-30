import { beforeEach, afterEach, it, expect, vi } from "vitest";
import {
  gateway,
  collection,
  numeric,
  normalized,
  periodIsValid,
} from "../network/client";
import { can, verifiedOperator } from "../security/authority";
import {
  inclusiveAges,
  calendarSeries,
  joinDiseaseSeries,
} from "../analytics/observations";
import { provincesForRegion, readAreaScopes } from "../analytics/AreaStudy";
import { decisionPayload } from "../governance/DiseaseVisibility";
import {
  checkCountResponse,
  type CountResponse,
  type CountRequest,
} from "../weather/countContract";
import { httpsArticle } from "../knowledge/referenceApi";
import { csvContent } from "../interface/RecordGrid";
import { reportHtml } from "../reporting/reportData";
import { operator, response, policyRows, countResult } from "./backendScenario";
beforeEach(() => {
  gateway.identify(null);
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("transport pins the verified identity, retains zero/false and encodes JSON null", async () => {
  const fetcher = vi.fn(async () => response({}));
  vi.stubGlobal("fetch", fetcher);
  localStorage.setItem("sd_token", "unverified");
  gateway.identify("verified");
  const signal = new AbortController().signal;
  await gateway.send("/api/example", {
    method: "PATCH",
    query: { zero: 0, flag: false, empty: "" },
    body: { reason: null },
    signal,
  });
  const [url, request] = fetcher.mock.calls[0] as unknown as [
    string,
    RequestInit,
  ];
  expect(url).toBe("/api/example?zero=0&flag=false");
  expect((request.headers as Headers).get("Authorization")).toBe(
    "Bearer verified",
  );
  expect(JSON.parse(String(request.body))).toEqual({ reason: null });
  expect(request.signal).toBe(signal);
});
it.each([401, 403, 409, 422, 503])(
  "transport preserves HTTP %i and structured code",
  async (status) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        response(
          { detail: { code: "EXAMPLE", message: "Backend explanation" } },
          status,
        ),
      ),
    );
    await expect(gateway.send("/api/example")).rejects.toMatchObject({
      status,
      code: "EXAMPLE",
      message: "Backend explanation",
    });
  },
);
it("permission checks match Backend role and legacy Admin semantics", () => {
  expect(can(operator as never, "admin.delete_user")).toBe(true);
  expect(
    can(
      {
        ...operator,
        role: "staff",
        permissions: ["admin.delete_user"],
      } as never,
      "admin.delete_user",
    ),
  ).toBe(false);
  expect(
    can(
      { ...operator, permissions: ["admin.create_user"] } as never,
      "admin.delete_user",
    ),
  ).toBe(false);
  expect(
    can(
      { ...operator, permissions: ["admin.create_user"] } as never,
      "feature.forecast",
    ),
  ).toBe(true);
});
it.each([
  { is_active: false },
  { role: "visitor" },
  { permissions: null },
  { id: 0 },
])("invalid identities are rejected %j", (change) =>
  expect(() => verifiedOperator({ ...operator, ...change })).toThrow(),
);
it("calendar projection keeps zero and missing months distinct, by exact group", () => {
  expect(
    calendarSeries([
      { period: "2025-01", case_count: 0 },
      { period: "2025-03", case_count: 4 },
    ]),
  ).toEqual([
    { label: "2025-01", cases: 0 },
    { label: "2025-02", cases: null },
    { label: "2025-03", cases: 4 },
  ]);
  expect(
    joinDiseaseSeries([
      { name: "A", records: [{ period: "2025-01", case_count: 0 }] },
      { name: "B", records: [{ period: "2025-01", case_count: 7 }] },
    ])[0],
  ).toEqual({ label: "2025-01", series0: 0, series1: 7 });
});
it("inclusive age validation distinguishes zero from omitted", () => {
  expect(inclusiveAges("", "")).toEqual({
    min_month_age: undefined,
    max_month_age: undefined,
  });
  expect(inclusiveAges("0", "0")).toEqual({
    min_month_age: 0,
    max_month_age: 0,
  });
  expect(() => inclusiveAges("5", "2")).toThrow();
});
it("empty/unmapped region never triggers a national request", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect(
    provincesForRegion(
      [{ code: "79", name: "Thành phố Hồ Chí Minh" }],
      [{ province_code: "", province_name: "Hồ Chí Minh", mien_code: "south" }],
      "south",
    ),
  ).toHaveLength(1);
  expect(
    await readAreaScopes([], new AbortController().signal, "province", "", ""),
  ).toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
});
it.each(["", "  ", "\t\n"])(
  "hide reason %j becomes null with unchanged CAS",
  (reason) =>
    expect(decisionPayload(policyRows()[0], reason)).toEqual({
      enabled: false,
      expected_version: 1,
      reason: null,
    }),
);
it("enable still requires a reason and limits remain 1000", () => {
  expect(() =>
    decisionPayload({ ...policyRows()[0], enabled: false }, " "),
  ).toThrow();
  expect(() => decisionPayload(policyRows()[0], "x".repeat(1001))).toThrow();
  expect(decisionPayload(policyRows()[0], "  Example  ").reason).toBe(
    "Example",
  );
});
const request: CountRequest = {
  age_group: "1-5 tuổi",
  gender: "Nam",
  top_k: 5,
  preview_mode: "ALL_MODELS",
  weather_input: "REALTIME_FORECAST",
  timezone: "Asia/Ho_Chi_Minh",
};
it("Count H14/log-count attribution contract is accepted", () => {
  const value = countResult() as CountResponse;
  expect(checkCountResponse(value, request)).toBe(value);
});
it.each([
  "family",
  "features",
  "sum",
  "ranking",
  "hash",
  "context",
  "empty",
  "direction",
])("Count rejects invalid %s", (kind) => {
  const value = countResult() as CountResponse;
  if (kind === "family") value.model_family = "v3" as never;
  if (kind === "features") value.results[0].explanation.factors.pop();
  if (kind === "sum") value.results[0].explanation.base_raw_log_count = 2;
  if (kind === "ranking") value.results[0].rank = 2;
  if (kind === "hash") value.model_manifest_sha256 = "";
  if (kind === "context") value.gender = "Nữ";
  if (kind === "empty") {
    value.results = [];
    value.returned_count = 0;
  }
  if (kind === "direction")
    value.results[0].explanation.factors[0].direction = "UP";
  expect(() => checkCountResponse(value, request)).toThrow();
});
it.each([
  "javascript:alert(1)",
  "http://example.org",
  "https://user:secret@example.org",
  "invalid",
])("reference URL fails closed %s", (value) =>
  expect(httpsArticle(value)).toBeNull(),
);
it("exports are real UTF8 CSV and escaped printable HTML", () => {
  const records = [{ name: "=CMD()", note: "<script>alert(1)</script>" }];
  expect(csvContent(records, ["name", "note"])).toContain("'=CMD()");
  const html = reportHtml("Test", ["name", "note"], records);
  expect(html.startsWith("<!doctype html>")).toBe(true);
  expect(html).not.toContain("<script>");
  expect(html).toContain("&lt;script&gt;");
});
it("Vietnamese normalization and response guards remain strict", () => {
  expect(normalized("Đà Nẵng")).toBe("da nang");
  expect(periodIsValid("2025-13")).toBe(false);
  expect(() => numeric(null)).toThrow();
  expect(() => collection([null])).toThrow();
});
