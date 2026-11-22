import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getAreaLocalRisks, getAreaRecommendations, getPublicDiseaseKnowledge, getPublicWeatherAIOptions, listAreaProvinces, setToken } from "../../lib/api";

beforeEach(() => { localStorage.clear(); setToken("isolated-auth-fixture"); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });
const helpers = [getAreaLocalRisks, getAreaRecommendations];

it.each(helpers)("protected area helper %s sends authentication and preserves its query", async read => {
  const body = read === getAreaLocalRisks ? [{ disease_group:"Fixture",recent_cases:3 }] : { top_risks:[], recommendations:["Fixture advice"] };
  const fetcher = vi.fn(async () => new Response(JSON.stringify(body),{status:200}));
  vi.stubGlobal("fetch",fetcher);
  expect(await read({provinceCode:"01"})).toEqual(body);
  const [path,request] = fetcher.mock.calls[0] as unknown as [string,RequestInit];
  expect(new URL(path,"http://isolated.invalid").searchParams.get("province_code")).toBe("01");
  expect(new Headers(request.headers).get("Authorization")).toBe("Bearer isolated-auth-fixture");
});

it.each([401,403,422,503])("area helpers preserve HTTP %i failures without returning empty success", async status => {
  vi.stubGlobal("fetch",vi.fn(async () => new Response(JSON.stringify({detail:"Fixture denied"}),{status})));
  for (const read of helpers) await expect(read()).rejects.toMatchObject({status,message:"Fixture denied"});
});

it("anonymous area calls do not invent credentials",async () => {
  setToken(null);
  const fetcher=vi.fn(async () => new Response(JSON.stringify({detail:"Authentication required"}),{status:401}));
  vi.stubGlobal("fetch",fetcher);
  await expect(getAreaRecommendations()).rejects.toMatchObject({status:401});
  expect(new Headers((fetcher.mock.calls[0] as unknown as [string,RequestInit])[1].headers).has("Authorization")).toBe(false);
});

it.each([getPublicDiseaseKnowledge,getPublicWeatherAIOptions,listAreaProvinces])("Parent public helper %s remains anonymous even with a stored Admin token",async read => {
  const fetcher=vi.fn(async () => new Response(JSON.stringify([]),{status:200}));
  vi.stubGlobal("fetch",fetcher);await read();
  expect(new Headers((fetcher.mock.calls[0] as unknown as [string,RequestInit])[1].headers).has("Authorization")).toBe(false);
});
