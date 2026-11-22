"""Parent realtime validation/projection regressions; no live DB or providers."""
import json
from datetime import date
from io import BytesIO
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import public
from app.services.weather_ai_features import WeatherFeatureBuilder
from app.services.weather_ai_explanations import Tier1ExplanationService
from app.services.weather_ai_count_parent_service import project_explanation


@pytest.fixture
def hourly_weather():
    times = pd.date_range('2026-10-21', periods=168, freq='h')
    return {'time': times.strftime('%Y-%m-%dT%H:%M').tolist(), **{
        key: [value] * 168 for key, value in [('temperature_2m', 28.), ('relative_humidity_2m', 75.),
            ('precipitation', 1.), ('rain', 1.), ('weather_code', 3.), ('wind_speed_10m', 5.), ('wind_gusts_10m', 8.)]}}


def mock_weather(monkeypatch, payload):
    monkeypatch.setattr('urllib.request.urlopen', lambda *_a, **_k: BytesIO(json.dumps({'hourly': payload}).encode()))


@pytest.mark.parametrize('fault', ['rain_null', 'missing_hour', 'one_hour_per_day', 'duplicate', 'infinity', 'nan', 'invalid_time', 'wrong_date', 'aware_time', 'null_hourly', 'null_time'])
def test_v3_realtime_rejects_incomplete_or_nonfinite_weather(registry, hourly_weather, monkeypatch, fault):
    h = hourly_weather
    if fault == 'rain_null': h['rain'] = [None] * 168
    elif fault == 'missing_hour': h = {k: v[:-1] for k, v in h.items()}
    elif fault == 'one_hour_per_day': h = {k: v[::24] for k, v in h.items()}
    elif fault == 'duplicate': h['time'][1] = h['time'][0]
    elif fault == 'infinity': h['temperature_2m'][3] = float('inf')
    elif fault == 'nan': h['relative_humidity_2m'][3] = float('nan')
    elif fault == 'invalid_time': h['time'][1] = 'not-a-time'
    elif fault == 'wrong_date': h['time'] = pd.date_range('2026-10-20', periods=168, freq='h').strftime('%Y-%m-%dT%H:%M').tolist()
    elif fault == 'aware_time': h['time'] = [v + '+07:00' for v in h['time']]
    elif fault == 'null_hourly': h = None
    elif fault == 'null_time': h['time'] = None
    mock_weather(monkeypatch, h)
    builder = WeatherFeatureBuilder(list(registry.feature_order), registry.category_mappings)
    with pytest.raises(ValueError):
        builder.prepare('1-5 tuổi', 'Nam', None, 10.7769, 106.7009, 'Asia/Ho_Chi_Minh', date(2026, 10, 27))


def test_v3_invalid_timezone_is_rejected_before_external_fetch(registry, monkeypatch):
    monkeypatch.setattr('urllib.request.urlopen', lambda *_a, **_k: pytest.fail('Invalid timezone must not fetch'))
    builder = WeatherFeatureBuilder(list(registry.feature_order), registry.category_mappings)
    with pytest.raises(ValueError):
        builder.prepare('1-5 tuổi', 'Nam', None, 10.7, 106.7, 'Not/A_Zone', None)


def test_valid_hourly_preserves_45_features_predictions_and_binary_shap(registry, hourly_weather, monkeypatch):
    builder = WeatherFeatureBuilder(list(registry.feature_order), registry.category_mappings)
    anchor = date(2026, 10, 27)
    old_values, _, _ = builder._select_from_daily(builder._daily_from_hourly(builder._hourly_frame(hourly_weather)), anchor)
    expected = builder.prepare('1-5 tuổi', 'Nam', old_values, None, None, 'Asia/Ho_Chi_Minh', anchor)
    mock_weather(monkeypatch, hourly_weather)
    actual = builder.prepare('1-5 tuổi', 'Nam', None, 10.7769, 106.7009, 'Asia/Ho_Chi_Minh', anchor)
    assert actual.raw == expected.raw and len(actual.raw) == 45
    pd.testing.assert_frame_equal(actual.encoded, expected.encoded)
    np.testing.assert_array_equal(registry.predict_scores(actual.encoded), registry.predict_scores(expected.encoded))
    for identifier in ['6', '169', '176']:
        phi, base, error = registry.local_contributions(identifier, actual.encoded)
        old_phi, old_base, _ = registry.local_contributions(identifier, expected.encoded)
        np.testing.assert_array_equal(phi, old_phi)
        assert base == old_base and error <= 1e-6


def test_v3_response_keeps_all_nonzero_native_contributions(registry, monkeypatch):
    phi = np.linspace(-0.4, 0.4, 45)
    monkeypatch.setattr(registry, 'local_contributions', lambda *_: (phi, -1., 0.))
    raw = {name: 1. for name in registry.feature_order}
    result = Tier1ExplanationService(registry).explain('169', pd.DataFrame(), raw)
    factors = result['positive_factors'] + result['negative_factors']
    assert len(result['positive_factors']) > 5 and len(result['negative_factors']) > 5
    assert {f['feature'] for f in factors} == {name for name, value in zip(registry.feature_order, phi) if abs(value) > 1e-12}
    assert sum(f['shap_value'] for f in factors) == pytest.approx(sum(phi))


def test_v3_public_weather_is_retired_without_running_model():
    app = FastAPI(); app.include_router(public.router)
    with TestClient(app) as client:
        response = client.post('/api/public/parent-risk', json={'age_group': '1-5 tuổi', 'gender': 'Nam', 'latitude': 10.7, 'longitude': 106.7})
    assert response.status_code == 410 and response.json()['detail']['code'] == 'PARENT_V3_RETIRED'


def projection(registry, contributions):
    factors = [SimpleNamespace(feature_name=name, feature_value=1., contribution_raw_log_count=contributions.get(name, 0.))
        for name in registry.feature_order]
    item = SimpleNamespace(disease_group_id='169', disease_name='Các bệnh viêm phổi', explanation=SimpleNamespace(factors=factors))
    response = SimpleNamespace(age_group='1-5 tuổi', gender='Nam', anchor_date=date(2026, 10, 27))
    return project_explanation(item, response)


def test_count_negative_net_wind_stays_mixed_in_details_and_out_of_positive_selectors(registry):
    explanation, selectors = projection(registry, {'age_group': 2.127896, 'month': 0.288315,
        'wind_speed_mean_current': 0.089803, 'wind_speed_max_current': -0.196492, 'gender': 0.069515})
    assert explanation.primary_factor_ids == ['age', 'calendar', 'gender']
    assert next(f for f in explanation.factors if f.factor_id == 'wind').direction == 'MIXED'
    assert 'wind' not in [s.factor_key for s in selectors]
    assert len(explanation.factors) == 8


def test_count_positive_net_mixed_group_is_not_relabelled_up(registry):
    explanation, selectors = projection(registry, {'wind_speed_mean_current': 0.4, 'wind_speed_max_current': -0.1})
    assert explanation.primary_factor_ids == ['wind']
    assert next(f for f in explanation.factors if f.factor_id == 'wind').direction == 'MIXED'
    assert [s.factor_key for s in selectors] == ['wind']


def test_count_without_positive_net_never_promotes_negative_groups(registry):
    explanation, selectors = projection(registry, {'wind_speed_mean_current': 0.1, 'wind_speed_max_current': -0.2, 'age_group': -0.3})
    assert explanation.primary_factor_ids == [] and selectors == []
    assert len(explanation.factors) == 8


def test_count_positive_ties_use_deterministic_label_order(registry):
    first, _ = projection(registry, {'age_group': 0.2, 'gender': 0.2, 'month': 0.2, 'temperature_mean_current': 0.2})
    second, _ = projection(registry, {'age_group': 0.2, 'gender': 0.2, 'month': 0.2, 'temperature_mean_current': 0.2})
    assert first.primary_factor_ids == second.primary_factor_ids == ['age', 'gender', 'calendar']
