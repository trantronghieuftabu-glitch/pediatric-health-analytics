/** Graduation Parent Count boundary. Validation and ranking authority remain on the server. */
import { request } from './api';
import type { DiseaseKnowledgeRow, TrustedReferenceSelector } from './api';
import { splitDiseaseLabel } from './disease';

export interface ParentCountRequest {
  age_group: string; gender: string;
  latitude: number; longitude: number; timezone?: 'Asia/Ho_Chi_Minh' | 'Asia/Bangkok';
}
export interface ParentCountIdentity { disease_group_id: string; disease_name: string }
export interface ParentCountFactor {
  factor_id: 'age' | 'gender' | 'calendar' | 'temperature' | 'humidity' | 'wind' | 'precipitation' | 'weather';
  display_name: string; display_value: string;
  direction: 'UP' | 'DOWN' | 'MIXED' | 'NEUTRAL'; group: 'DEMOGRAPHIC' | 'CALENDAR' | 'WEATHER';
  contribution_log_expected_count?: number | null;
}
export interface ParentCountResult extends ParentCountIdentity {
  rank: number; limited_training_data: boolean; reliability_status: 'NOT_ESTABLISHED';
  knowledge_identity: ParentCountIdentity;
  explanation: ParentCountIdentity & { semantics: 'MODEL_CONTRIBUTION_NOT_CAUSAL'; factors: ParentCountFactor[]; primary_factor_ids?: string[] };
  reference_selectors: TrustedReferenceSelector[];
}
export interface ParentCountResponse {
  model_family: 'count_v2'; response_kind: 'parent_count_ranking_v1'; status: 'OK' | 'NO_ELIGIBLE_DISEASES';
  anchor_date: string; age_group: string; gender: string; top_k_requested: number;
  eligible_count: number; returned_count: number; horizon_days: 14;
  weather_provenance: { weather_context_source: 'forecast_runtime'; anchor_date: string;
    history_days_available: 7; current_day_complete: false; coverage_verification: 'complete_hourly_window';
    timezone: 'Asia/Ho_Chi_Minh' | 'Asia/Bangkok' };
  model_manifest_sha256: string; feature_schema_sha256: string; ranking_rule_sha256: string; policy_snapshot_revision: string;
  caveats: Array<'FORECAST_DAY_NOT_OBSERVED_COMPLETE' | 'GEOGRAPHIC_CALIBRATION_NOT_ESTABLISHED' | 'NOT_DIAGNOSIS_OR_PERSONAL_PROBABILITY'>;
  results: ParentCountResult[];
}
const fail = (): never => { throw new Error('Phản hồi Parent Count không hợp lệ.'); };
function object(value: unknown, keys: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const row = value as Record<string, unknown>;
  const expected = keys.split(' ');
  if (Object.keys(row).length !== expected.length || expected.some(key => !Object.hasOwn(row, key))) return fail();
  return row;
}
function text(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0; }
function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}
function identity(value: unknown, expected?: ParentCountIdentity) {
  const row = object(value, 'disease_group_id disease_name');
  if (!text(row.disease_group_id) || !/^[1-9]\d{0,5}$/.test(row.disease_group_id) || !text(row.disease_name)
    || (expected && (row.disease_group_id !== expected.disease_group_id || row.disease_name !== expected.disease_name))) fail();
  return row as unknown as ParentCountIdentity;
}
const factorGroups: Record<ParentCountFactor['factor_id'], ParentCountFactor['group']> = {
  age: 'DEMOGRAPHIC', gender: 'DEMOGRAPHIC', calendar: 'CALENDAR', temperature: 'WEATHER', humidity: 'WEATHER', wind: 'WEATHER', precipitation: 'WEATHER', weather: 'WEATHER',
};
const ageGroups = ['1-5 tuổi', '11-15 tuổi', '6-10 tuổi', 'Dưới 1 tuổi', 'Không rõ', 'Trên 15 tuổi'];
export function parseParentCountResponse(value: unknown, expected?: ParentCountRequest): ParentCountResponse {
  const row = object(value, 'model_family response_kind status anchor_date age_group gender top_k_requested eligible_count returned_count horizon_days weather_provenance model_manifest_sha256 feature_schema_sha256 ranking_rule_sha256 policy_snapshot_revision caveats results');
  if (row.model_family !== 'count_v2' || row.response_kind !== 'parent_count_ranking_v1'
    || !['OK', 'NO_ELIGIBLE_DISEASES'].includes(String(row.status)) || row.horizon_days !== 14
    || !text(row.anchor_date) || !/^\d{4}-\d{2}-\d{2}$/.test(row.anchor_date)
    || !Number.isFinite(Date.parse(row.anchor_date)) || new Date(row.anchor_date).toISOString().slice(0, 10) !== row.anchor_date
    || !ageGroups.includes(String(row.age_group)) || !['Nam', 'Nữ'].includes(String(row.gender))
    || !integer(row.top_k_requested, 1, 20) || !integer(row.eligible_count, 0, 221) || !integer(row.returned_count, 0, 20)
    || row.returned_count !== Math.min(row.top_k_requested, row.eligible_count)
    || (row.status === 'NO_ELIGIBLE_DISEASES') !== (row.eligible_count === 0)
    || !Array.isArray(row.results) || row.results.length !== row.returned_count) fail();
  if (expected && (String(row.age_group).toLocaleLowerCase() !== expected.age_group.trim().toLocaleLowerCase()
    || String(row.gender).toLocaleLowerCase() !== expected.gender.trim().toLocaleLowerCase())) fail();
  for (const key of ['model_manifest_sha256', 'feature_schema_sha256', 'ranking_rule_sha256', 'policy_snapshot_revision']) {
    if (!text(row[key]) || !/^[a-f0-9]{64}$/.test(row[key])) fail();
  }
  const weather = object(row.weather_provenance, 'weather_context_source anchor_date history_days_available current_day_complete coverage_verification timezone');
  if (weather.weather_context_source !== 'forecast_runtime' || weather.anchor_date !== row.anchor_date
    || weather.history_days_available !== 7 || weather.current_day_complete !== false
    || weather.coverage_verification !== 'complete_hourly_window' || !['Asia/Ho_Chi_Minh', 'Asia/Bangkok'].includes(String(weather.timezone))
    || (expected && weather.timezone !== (expected.timezone ?? 'Asia/Ho_Chi_Minh'))) fail();
  const caveats = ['FORECAST_DAY_NOT_OBSERVED_COMPLETE', 'GEOGRAPHIC_CALIBRATION_NOT_ESTABLISHED', 'NOT_DIAGNOSIS_OR_PERSONAL_PROBABILITY'];
  if (!Array.isArray(row.caveats) || row.caveats.length !== caveats.length || new Set(row.caveats).size !== caveats.length || row.caveats.some(c => !caveats.includes(c))) fail();
  const ids = new Set<string>();
  for (const [index, value] of (row.results as unknown[]).entries()) {
    const item = object(value, 'disease_group_id disease_name rank limited_training_data reliability_status knowledge_identity explanation reference_selectors');
    const owner = identity({ disease_group_id: item.disease_group_id, disease_name: item.disease_name });
    if (ids.has(owner.disease_group_id) || item.rank !== index + 1 || typeof item.limited_training_data !== 'boolean' || item.reliability_status !== 'NOT_ESTABLISHED') fail();
    ids.add(owner.disease_group_id); identity(item.knowledge_identity, owner);
    const hasPrimary = Object.prototype.hasOwnProperty.call(item.explanation ?? {}, 'primary_factor_ids');
    const explanation = object(item.explanation, 'disease_group_id disease_name semantics factors' + (hasPrimary ? ' primary_factor_ids' : ''));
    identity({ disease_group_id: explanation.disease_group_id, disease_name: explanation.disease_name }, owner);
    if (explanation.semantics !== 'MODEL_CONTRIBUTION_NOT_CAUSAL' || !Array.isArray(explanation.factors) || explanation.factors.length !== 8) fail();
    const factors = new Set<string>();
    for (const value of explanation.factors as unknown[]) {
      // Earlier saved snapshots contain only qualitative directions.
      const quantified = Object.prototype.hasOwnProperty.call(value ?? {}, 'contribution_log_expected_count');
      const factor = object(value, 'factor_id display_name display_value direction group'
        + (quantified ? ' contribution_log_expected_count' : ''));
      if (!text(factor.factor_id) || !Object.hasOwn(factorGroups, factor.factor_id) || factors.has(factor.factor_id)
        || !text(factor.display_name) || !text(factor.display_value) || !['UP', 'DOWN', 'MIXED', 'NEUTRAL'].includes(String(factor.direction))
        || factor.group !== factorGroups[factor.factor_id as ParentCountFactor['factor_id']]) fail();
      if (quantified) {
        const contribution = factor.contribution_log_expected_count;
        if (factor.direction === 'MIXED' ? contribution !== null
          : typeof contribution !== 'number' || !Number.isFinite(contribution)
            || (factor.direction === 'UP' && contribution <= 0)
            || (factor.direction === 'DOWN' && contribution >= 0)
            || (factor.direction === 'NEUTRAL' && contribution !== 0)) fail();
      }
      factors.add(factor.factor_id as string);
    }
    if (hasPrimary) {
      const primary = explanation.primary_factor_ids;
      if (!Array.isArray(primary) || primary.length > 3 || new Set(primary).size !== primary.length
        || primary.some(id => typeof id !== 'string' || !factors.has(id)
          || !(explanation.factors as ParentCountFactor[]).some(f => f.factor_id === id && ['UP', 'MIXED'].includes(f.direction)))) fail();
    }
    if (!Array.isArray(item.reference_selectors) || item.reference_selectors.length > 8) fail();
    const selectors = new Set<string>();
    for (const value of item.reference_selectors as unknown[]) {
      const selector = object(value, 'disease_group_id factor_type factor_key factor_value');
      const valid = selector.factor_type === 'WEATHER' ? ['temperature', 'humidity', 'precipitation', 'wind', 'weather_condition'].includes(String(selector.factor_key)) && selector.factor_value === null
        : selector.factor_type === 'AGE' ? selector.factor_key === 'age_group' && selector.factor_value === row.age_group
        : selector.factor_type === 'SEX' ? selector.factor_key === 'gender' && selector.factor_value === row.gender
        : selector.factor_type === 'SEASONALITY' && selector.factor_key === 'time_of_year' && selector.factor_value === null;
      const key = JSON.stringify([selector.disease_group_id, selector.factor_type, selector.factor_key, selector.factor_value]);
      if (!valid || selector.disease_group_id !== owner.disease_group_id || selectors.has(key)) fail();
      selectors.add(key);
    }
  }
  return value as ParentCountResponse;
}

export async function predictPublicParentCountV2(payload: ParentCountRequest, signal?: AbortSignal) {
  const value = await request<unknown>('/api/public/parent-count-v2', {
    method: 'POST', skipAuth: true, signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  return parseParentCountResponse(value, payload);
}

/** Existing guidance has names, no canonical ID. Require one exact name match;
 * never choose a fuzzy/ambiguous group or conflate its DB row ID with model ID.
 */
export function matchParentCountKnowledge(result: ParentCountResult, rows: DiseaseKnowledgeRow[]) {
  if (result.knowledge_identity.disease_group_id !== result.disease_group_id || result.knowledge_identity.disease_name !== result.disease_name) return null;
  const normalize = (name: string) => splitDiseaseLabel(name).vi.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').trim();
  const matches = rows.filter(row => normalize(row.disease_group) === normalize(result.knowledge_identity.disease_name));
  return matches.length === 1 ? { disease_group_id: result.disease_group_id, knowledge: matches[0] } : null;
}
