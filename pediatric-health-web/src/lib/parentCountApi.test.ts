import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setToken } from './api';
import type { WeatherAIPredictResponse } from './api';
import { matchParentCountKnowledge, parseParentCountResponse, predictPublicParentCountV2 } from './parentCountApi';
import type { ParentCountResponse } from './parentCountApi';
import { parentCountFixture } from '@/test/parentCountFixtures';

const body = { age_group: 'Dưới 1 tuổi', gender: 'Nam', top_k: 5, latitude: 10.8, longitude: 106.6 };
const fetchMock = vi.fn();

it('accepts explicit positive-net primary IDs and preserves MIXED labels without raw values', () => {
  const value = parentCountFixture();
  value.results[0].explanation.primary_factor_ids = ['age', 'wind'];
  expect(parseParentCountResponse(value).results[0].explanation.primary_factor_ids).toEqual(['age', 'wind']);
  expect(parseParentCountResponse(value).results[0].explanation.factors.find(f => f.factor_id === 'wind')?.direction).toBe('MIXED');
});

it.each([['unknown'], ['age', 'age'], ['age', 'gender', 'calendar', 'wind'], ['age', 123], null].map(ids => ({ ids })))('rejects invalid primary selection $ids', ({ ids }) => {
  const value = parentCountFixture();
  (value.results[0].explanation as unknown as Record<string, unknown>).primary_factor_ids = ids;
  expect(() => parseParentCountResponse(value)).toThrow();
});

it('rejects a pure DOWN group promoted into the positive primary selection', () => {
  const value = parentCountFixture();
  value.results[0].explanation.factors[0].direction = 'DOWN';
  value.results[0].explanation.primary_factor_ids = ['age'];
  expect(() => parseParentCountResponse(value)).toThrow();
});
beforeEach(() => { vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset(); setToken('private-token'); });
afterEach(() => { vi.unstubAllGlobals(); setToken(null); });

// Compile-time contracts: no implicit coercion between these response families.
function separateTypes(count: ParentCountResponse, v3: WeatherAIPredictResponse) {
  // @ts-expect-error Count is not V3 (no ranking_score/predictions/context aliases).
  const wrongV3: WeatherAIPredictResponse = count;
  // @ts-expect-error V3 is not a discriminated Count response.
  const wrongCount: ParentCountResponse = v3;
  return [wrongV3, wrongCount];
}

describe('isolated public Parent Count adapter', () => {
  it('parses Count only and sends public request with cancellation and no auth', async () => {
    const value = parentCountFixture(); const controller = new AbortController();
    fetchMock.mockResolvedValue(new Response(JSON.stringify(value), { status: 200 }));
    expect(await predictPublicParentCountV2(body, controller.signal)).toEqual(value);
    const [path, options] = fetchMock.mock.calls[0];
    expect(path).toBe('/api/public/parent-count-v2');
    expect(options.signal).toBe(controller.signal); expect(options.headers.Authorization).toBeUndefined();
    expect(JSON.parse(options.body)).toEqual(body);
  });
  it('preserves disabled reason without retry/fallback', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ detail: { code: 'COUNT_PARENT_V2_DISABLED', message: 'Disabled' } }), { status: 404 }));
    await expect(predictPublicParentCountV2(body)).rejects.toMatchObject({ status: 404, code: 'COUNT_PARENT_V2_DISABLED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('propagates abort without fallback', async () => {
    fetchMock.mockRejectedValue(new DOMException('Aborted', 'AbortError'));
    await expect(predictPublicParentCountV2(body, new AbortController().signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('rejects V3 rather than inventing Count fields', () => {
    expect(() => parseParentCountResponse({ predictions: [], top_risks: [], model: { model_type: 'LightGBM' } })).toThrow();
  });
  it('accepts explicit empty and no disabled refill', () => {
    const value = parentCountFixture(); value.status = 'NO_ELIGIBLE_DISEASES'; value.eligible_count = value.returned_count = 0; value.results = [];
    expect(parseParentCountResponse(value).results).toEqual([]);
  });
  it.each(['ranking_score', 'probability', 'risk_percentage', 'estimated_count_h14', 'raw_log_count'])('rejects %s aliases at every projection boundary', key => {
    for (const at of ['top', 'result', 'explanation', 'factor']) {
      const value = parentCountFixture();
      const target = at === 'top' ? value : at === 'result' ? value.results[0] : at === 'explanation' ? value.results[0].explanation : value.results[0].explanation.factors[0];
      Object.assign(target, { [key]: 0.5 }); expect(() => parseParentCountResponse(value)).toThrow();
    }
  });
  const cases: Array<[string, (v: any) => void]> = [
    ['family', v => v.model_family = 'v3'], ['kind', v => v.response_kind = 'preview'], ['status', v => v.status = 'OTHER'],
    ['id', v => v.results[0].disease_group_id = '../169'], ['empty id', v => v.results[0].disease_group_id = ''],
    ['duplicate', v => { v.results.push(structuredClone(v.results[0])); v.results[1].rank = 2; v.eligible_count = v.returned_count = 2; }],
    ['rank', v => v.results[0].rank = 2], ['rank nonfinite', v => v.results[0].rank = Infinity],
    ['count mismatch', v => v.returned_count = 2], ['topk overflow', v => v.top_k_requested = 21],
    ['eligible NaN', v => v.eligible_count = NaN], ['false empty', v => v.status = 'NO_ELIGIBLE_DISEASES'],
    ['no refill', v => v.eligible_count = 7], ['missing snapshot', v => delete v.policy_snapshot_revision],
    ['hash', v => v.model_manifest_sha256 = 'path'], ['date', v => v.anchor_date = '2026-02-31'],
    ['weather date', v => v.weather_provenance.anchor_date = '2026-10-14'],
    ['observed spoof', v => v.weather_provenance.weather_context_source = 'observed_historical'],
    ['complete spoof', v => v.weather_provenance.current_day_complete = true], ['timezone', v => v.weather_provenance.timezone = 'UTC'],
    ['missing caveat', v => v.caveats.pop()], ['unknown caveat', v => v.caveats[0] = 'ANY'],
    ['knowledge id', v => v.results[0].knowledge_identity.disease_group_id = '170'],
    ['knowledge name', v => v.results[0].knowledge_identity.disease_name = 'Other group'],
    ['explanation id', v => v.results[0].explanation.disease_group_id = '170'],
    ['explanation name', v => v.results[0].explanation.disease_name = 'Other group'],
    ['reference id', v => v.results[0].reference_selectors[0].disease_group_id = '170'],
    ['reference category', v => v.results[0].reference_selectors[0].factor_value = '6-10 tuổi'],
    ['reference key', v => v.results[0].reference_selectors[0].factor_key = 'arbitrary'],
    ['reference duplicate', v => v.results[0].reference_selectors.push(structuredClone(v.results[0].reference_selectors[0]))],
    ['reference duplicate reordered', v => {
      const s = v.results[0].reference_selectors[0];
      v.results[0].reference_selectors.push({ factor_value: s.factor_value, factor_key: s.factor_key, factor_type: s.factor_type, disease_group_id: s.disease_group_id });
    }],
    ['factor missing', v => v.results[0].explanation.factors.pop()],
    ['factor duplicate', v => v.results[0].explanation.factors[1] = v.results[0].explanation.factors[0]],
    ['factor group', v => v.results[0].explanation.factors[0].group = 'WEATHER'],
    ['factor direction', v => v.results[0].explanation.factors[0].direction = 'PROBABILITY'],
    ['raw key', v => v.results[0].explanation.factors[0].factor_id = 'day_of_year_sin'],
    ['factor numeric nonfinite', v => v.results[0].explanation.factors[0].display_value = Infinity],
    ['factor empty', v => v.results[0].explanation.factors[0].display_name = ''],
    ['reliability', v => v.results[0].reliability_status = 'HIGH_CONFIDENCE'],
  ];
  it.each(cases)('rejects malformed %s', (_name, mutate) => {
    const value = parentCountFixture(); mutate(value); expect(() => parseParentCountResponse(value)).toThrow();
  });
  it('accepts log-scale contributions only when they match the declared direction', () => {
    const value = parentCountFixture();
    const factor = value.results[0].explanation.factors[0];
    for (const [direction, contribution] of [['UP', 0.125], ['DOWN', -0.3], ['NEUTRAL', 0], ['MIXED', null]] as const) {
      Object.assign(factor, { direction, contribution_log_expected_count: contribution });
      value.results[0].explanation.primary_factor_ids = [];
      expect(parseParentCountResponse(value)).toBe(value);
    }
    Object.assign(factor, { direction: 'MIXED', contribution_log_expected_count: 0.2 });
    expect(() => parseParentCountResponse(value)).toThrow();
    Object.assign(factor, { direction: 'UP', contribution_log_expected_count: -0.2 });
    expect(() => parseParentCountResponse(value)).toThrow();
  });
  it.each(['age', 'gender', 'timezone'])('checks response against request %s', kind => {
    const value = parentCountFixture(); const input = { ...body, timezone: 'Asia/Ho_Chi_Minh' as const };
    if (kind === 'age') input.age_group = '1-5 tuổi';
    if (kind === 'gender') input.gender = 'Nữ';
    if (kind === 'timezone') Object.assign(input, { timezone: 'Asia/Bangkok' });
    expect(() => parseParentCountResponse(value, input)).toThrow();
  });
  it('accepts the server limit independently of the request', () => {
    const value = parentCountFixture();
    value.top_k_requested = 8;
    expect(parseParentCountResponse(value, body).top_k_requested).toBe(8);
  });
  it('keeps guidance symptoms/prevention/warnings associated with the exact disease only', () => {
    const result = parentCountFixture().results[0];
    const correct = { id: 999, disease_group: result.disease_name, title: 'Guide', symptoms: 'Symptoms A', prevention: 'Care A', warning_signs: 'Warning A' };
    const other = { ...correct, id: 169, disease_group: 'Other group', symptoms: 'Wrong symptoms' };
    expect(matchParentCountKnowledge(result, [other, correct])).toEqual({ disease_group_id: '169', knowledge: correct });
    expect(matchParentCountKnowledge(result, [other])).toBeNull();
    expect(matchParentCountKnowledge(result, [correct, { ...correct, id: 1000 }])).toBeNull();
  });
  it('does not couple knowledge or references fetches to prediction resolution', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(parentCountFixture()), { status: 200 }));
    await predictPublicParentCountV2(body);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('keeps Count API imports inside the dedicated Count presentation boundary', () => {
    const sources = import.meta.glob<string>('../app/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    for (const [path, source] of Object.entries(sources).filter(([path]) => !/\.test\./.test(path) && !path.includes('/parent/count/') && !path.includes('/parent-modern/'))) {
      expect(source, path).not.toMatch(/parentCountApi|predictPublicParentCountV2|parent-count-v2/);
    }
  });
});
