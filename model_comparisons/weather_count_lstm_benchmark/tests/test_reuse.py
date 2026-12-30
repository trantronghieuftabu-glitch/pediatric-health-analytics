import copy
from dataclasses import replace
import numpy as np
import pandas as pd
import pytest
from gru_bench.dataset import make_windows as gru_windows, TrainPreprocessor
from gru_bench.evaluation import evaluate as gru_evaluate
from poisson_bench.evaluation.metrics import evaluate as canonical_evaluate
from lstm_bench.common import GRU, M2, config, read_json, save_json, sha
from lstm_bench.dataset import make_windows
from lstm_bench.evaluation import evaluate


def test_same_full_inputs_labels_and_IDs_as_GRU(dataset, parts):
    for part, count in zip(parts, [12864, 2748]):
        old = dataset.source.load(part.split)
        assert part.weather.shape == (count, 7, 13) and part.target.shape == (count, 221)
        for a, b in [(part.weather, old.weather), (part.target, old.target), (part.window_dates, old.window_dates)]:
            np.testing.assert_array_equal(a, b)
        pd.testing.assert_frame_equal(part.static, old.static)
        assert part.query_ids == old.query_ids and part.disease_ids == old.disease_ids
        assert list(part.disease_ids) == read_json(M2 / 'models/final_221/manifest.json')['disease_ids']
    assert not set(parts[0].query_ids) & set(parts[1].query_ids)


@pytest.mark.parametrize('date', ['2022-01-01', '2023-02-01', '2024-03-01'])
def test_exact_seven_day_order_at_boundaries(dataset, date):
    assert make_windows is gru_windows
    weather, dates = make_windows(dataset.source.daily, [pd.Timestamp(date)])
    expected = pd.date_range(pd.Timestamp(date) - pd.Timedelta(days=6), date)
    np.testing.assert_array_equal(dates[0], expected.to_numpy())
    np.testing.assert_array_equal(weather[0], dataset.source.daily.loc[expected].to_numpy())


def test_no_future_weather_and_no_missing_day_imputation(dataset):
    anchor = pd.Timestamp('2023-04-10')
    expected = make_windows(dataset.source.daily, [anchor])[0]
    changed = dataset.source.daily.astype(float).copy()
    changed.loc[anchor + pd.Timedelta(days=1):anchor + pd.Timedelta(days=13)] = 99999
    np.testing.assert_array_equal(make_windows(changed, [anchor])[0], expected)
    with pytest.raises(ValueError, match='Incomplete'):
        make_windows(changed.drop(anchor - pd.Timedelta(days=1)), [anchor])


def test_identical_Train_scaler_mappings_and_no_refit(parts, processor, monkeypatch):
    original = read_json(GRU / 'data/shared/preprocessor.json')
    assert processor.state == original == TrainPreprocessor().fit(parts[0]).state
    before = copy.deepcopy(processor.state)
    for part in parts:
        expected = TrainPreprocessor(original).transform(part)
        for a, b in zip(processor.transform(part), expected):
            np.testing.assert_array_equal(a, b)
    processor.transform(replace(parts[1], weather=parts[1].weather + 100000))
    assert processor.state == before
    with pytest.raises(ValueError, match='Train only'):
        TrainPreprocessor().fit(parts[1])
    def forbidden(*args):
        raise AssertionError('Refitting preprocessing is forbidden')
    monkeypatch.setattr(TrainPreprocessor, 'fit', forbidden)
    processor.transform(parts[1])


def test_hyperparameters_exactly_inherited_except_trial_names():
    old = read_json(GRU / 'configs/experiment.json')
    new = config()
    for key, value in old.items():
        if key != 'trials':
            assert new[key] == value
    assert [t['hidden_size'] for t in new['trials']] == [32, 64]


def test_evaluator_identity_parity_zero_queries_and_order(parts):
    assert evaluate is gru_evaluate
    part = parts[1].subset(24)
    prediction = np.ones_like(part.target, dtype=float)
    assert evaluate(part, prediction)[0] == canonical_evaluate(part.target, prediction, part.query_ids, part.disease_ids)[0]
    with pytest.raises(ValueError, match='disease order'):
        evaluate(part, prediction, disease_ids=part.disease_ids[::-1])
    with pytest.raises(ValueError, match='query order'):
        evaluate(part, prediction, query_ids=part.query_ids[::-1])
    empty = replace(part, target=np.zeros_like(part.target))
    metrics = evaluate(empty, prediction)[0]
    assert metrics['NDCG@5'] is None and metrics['Recall@5'] is None and metrics['zero_relevance_queries'] == 24


def test_Test_gate_cannot_reuse_GRU_lock(dataset, artifact_dir):
    before = list(dataset.source.shared.access_log)
    with pytest.raises(ValueError, match='Test forbidden'):
        dataset.load('test')
    lock = artifact_dir / 'fake.json'
    save_json(lock, {'stage': 'FINAL_REFITS_COMPLETE', 'family': 'multioutput_gru', 'scope': 'full'})
    with pytest.raises(ValueError, match='Invalid LSTM final lock'):
        dataset.load('test', final_lock=lock)
    assert dataset.source.shared.access_log == before


def test_coverage_zero_and_purge_contract_unchanged():
    source = read_json(GRU / 'data/shared/manifest.json')
    assert len(source['hospital_unobserved_global_dates']) == 40
    assert source['target_contract']['missing_valid_pair_means'] == 0
    assert all(p['purge_days'] == 13 for p in source['purge'])
    assert source['split_counts'] == {'train': 12864, 'validation': 2748, 'test': 2772}
