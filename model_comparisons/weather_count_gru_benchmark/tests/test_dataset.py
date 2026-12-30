from dataclasses import replace
import copy
import numpy as np
import pandas as pd
import pytest
from gru_bench.common import M2, POISSON, STATIC_ORDER, borrow_m2, read_json
from gru_bench.dataset import make_windows, TrainPreprocessor


def test_shared_shapes_IDs_targets_and_coverage(partitions, dataset):
    tr, va = partitions
    assert tr.weather.shape == (12864, 7, 13)
    assert va.weather.shape == (2748, 7, 13)
    assert tr.target.shape == (12864, 221) and va.target.shape == (2748, 221)
    assert list(tr.disease_ids) == read_json(M2 / 'models/final_221/manifest.json')['disease_ids']
    assert list(tr.static.columns) == list(STATIC_ORDER)
    assert not set(tr.query_ids) & set(va.query_ids)
    manifest = read_json(POISSON / 'data/shared/manifest.json')
    assert len(manifest['hospital_unobserved_global_dates']) == 40
    assert manifest['target_contract']['missing_valid_pair_means'] == 0
    assert all(x['purge_days'] == 13 for x in manifest['purge'])


@pytest.mark.parametrize('anchor', ['2021-02-01', '2022-01-01', '2024-03-01'])
def test_seven_days_across_month_year_and_leap_boundaries(dataset, anchor):
    weather, dates = make_windows(dataset.daily, [pd.Timestamp(anchor)])
    expected = pd.date_range(pd.Timestamp(anchor) - pd.Timedelta(days=6), anchor)
    assert np.array_equal(dates[0], expected.to_numpy())
    np.testing.assert_array_equal(weather[0], dataset.daily.loc[expected].to_numpy())
    assert dates[0, -1] == np.datetime64(anchor) and len(dates[0]) == 7


def test_future_weather_never_changes_current_window(dataset):
    date = pd.Timestamp('2023-04-10')
    expected, _ = make_windows(dataset.daily, [date])
    changed = dataset.daily.astype(float).copy()
    changed.loc[date + pd.Timedelta(days=1): date + pd.Timedelta(days=13)] = 99999
    actual, _ = make_windows(changed, [date])
    np.testing.assert_array_equal(actual, expected)


def test_missing_day_rejected(dataset):
    daily = dataset.daily.drop(pd.Timestamp('2023-04-05'))
    with pytest.raises(ValueError, match='Incomplete'):
        make_windows(daily, ['2023-04-10'])


def test_all_13_daily_features_independently_match_hourly_formula(dataset):
    hourly, _ = borrow_m2('prepare_weather_data.py').read_weather_hourly(M2 / 'data/raw/weather/weather_hcm_history.csv')
    mapping = {'temperature': 'temperature_2m', 'humidity': 'relative_humidity_2m'}
    independent = []
    for _, group in hourly.groupby(hourly.time.dt.normalize(), sort=True):
        row = {}
        codes, counts = np.unique(group.weather_code.to_numpy(), return_counts=True)
        row['weather_code_current'] = codes[np.argmax(counts)]
        for name, source in mapping.items():
            x = group[source].to_numpy()
            row.update({name + '_mean_current': x.mean(), name + '_max_current': x.max(), name + '_min_current': x.min()})
        row.update(wind_speed_mean_current=group.wind_speed_10m.to_numpy().mean(),
                   wind_speed_max_current=group.wind_speed_10m.to_numpy().max(),
                   precipitation_sum_current=group.precipitation.to_numpy().sum(),
                   rain_sum_current=group.rain.to_numpy().sum(),
                   wind_gust_max_current=group.wind_gusts_10m.to_numpy().max(),
                   rain_day_current=float(group.rain.to_numpy().sum() > 0))
        independent.append([round(float(row[c]), 6) for c in dataset.daily_order])
    assert len(independent) == 1581
    np.testing.assert_allclose(independent, dataset.daily.to_numpy(), rtol=0, atol=1e-10)


def test_current_weather_matches_all_original_contexts_without_reading_Test_labels(dataset):
    contexts = pd.read_csv(M2 / 'data/processed/contexts.csv.gz')
    dates = pd.to_datetime(contexts.anchor_date)
    np.testing.assert_allclose(dataset.daily.loc[dates].to_numpy(), contexts[list(dataset.daily_order)].to_numpy(), atol=1e-10, rtol=0)


def test_static_is_at_D_and_context_identity_matches(partitions):
    for part in partitions:
        dates = pd.to_datetime(part.window_dates[:, -1])
        np.testing.assert_array_equal(part.static.month, dates.month)
        np.testing.assert_allclose(part.static.day_of_year_sin, np.sin(2 * np.pi * dates.dayofyear / 365.25), atol=1e-14)
        np.testing.assert_allclose(part.static.day_of_year_cos, np.cos(2 * np.pi * dates.dayofyear / 365.25), atol=1e-14)
        assert all(q[1:9] == d.strftime('%Y%m%d') for q, d in zip(part.query_ids, dates))
        expected = pd.read_csv(M2 / f'data/splits/{part.split}_query_ids.csv').query_id.tolist()
        assert expected == list(part.query_ids)


def test_scaler_fits_Train_only_and_transform_does_not_mutate(partitions, state):
    tr, va = partitions
    processor = TrainPreprocessor().fit(tr)
    np.testing.assert_allclose(processor.state['weather_mean'], tr.weather.reshape(-1, 13).mean(axis=0), rtol=0, atol=0)
    assert processor.state == state
    before = copy.deepcopy(processor.state)
    shifted = replace(va, weather=va.weather + 100000)
    processor.transform(shifted)
    assert before == processor.state
    with pytest.raises(ValueError, match='Train only'):
        TrainPreprocessor().fit(va)
    with pytest.raises(ValueError, match='already fitted'):
        processor.fit(va)


@pytest.mark.parametrize('failure', ['nan', 'inf', 'negative_target', 'fraction_target', 'feature_order', 'disease_order', 'unknown_category'])
def test_invalid_inputs_fail_closed(partitions, state, failure):
    part = copy.deepcopy(partitions[0].subset(12))
    if failure == 'nan':
        part.weather[0, 0, 0] = np.nan
    if failure == 'inf':
        part.weather[0, 0, 0] = np.inf
    if failure == 'negative_target':
        part.target[0, 0] = -1
    if failure == 'fraction_target':
        part.target = part.target.astype(float)
        part.target[0, 0] = .5
    if failure == 'feature_order':
        part.daily_order = part.daily_order[::-1]
    if failure == 'disease_order':
        part.disease_ids = part.disease_ids[::-1]
    if failure == 'unknown_category':
        part.static['gender'] = 'UNKNOWN'
    with pytest.raises(ValueError):
        if failure in ['negative_target', 'fraction_target']:
            TrainPreprocessor().fit(part)
        else:
            TrainPreprocessor(state).transform(part)


def test_Test_labels_blocked_before_final_refit(dataset):
    count = len(dataset.shared.access_log)
    with pytest.raises(ValueError, match='Test forbidden'):
        dataset.load('test')
    assert len(dataset.shared.access_log) == count


def test_invalid_final_lock_does_not_open_Test_labels(dataset, artifact_dir):
    import json
    path = artifact_dir / 'fake_final_lock.json'
    path.write_text(json.dumps({'stage': 'SELECTION_LOCKED', 'family': 'multioutput_gru'}), encoding='utf-8')
    before = list(dataset.shared.access_log)
    with pytest.raises(ValueError, match='Invalid GRU final lock'):
        dataset.load('test', final_lock=path)
    assert dataset.shared.access_log == before


def test_borrowed_source_hash_mismatch_fails(monkeypatch):
    import gru_bench.dataset as module
    monkeypatch.setattr(module, 'sha', lambda _: 'INVALID')
    with pytest.raises(ValueError, match='Borrowed source changed'):
        module.SequenceDataset()


def test_static_order_mismatch_is_not_silently_reordered(partitions, state):
    part = partitions[0].subset(12)
    part = replace(part, static=part.static.iloc[:, ::-1])
    with pytest.raises(ValueError, match='Static feature order'):
        TrainPreprocessor(state).transform(part)
