import copy
from dataclasses import replace
import numpy as np
import pandas as pd
import pytest
from lstm_bench.dataset import LSTMDataset
from gru_bench.dataset import make_windows as gru_windows, TrainPreprocessor
from lstm_bench.evaluation import evaluate as lstm_evaluate
from poisson_bench.evaluation.metrics import evaluate as canonical_evaluate
from tcn_bench.dataset import make_windows
from tcn_bench.evaluation import evaluate
from tcn_bench.common import GRU, config, read_json, save_json


def test_full_data_ID_target_and_representation_match_GRU_LSTM(dataset, parts):
    previous = LSTMDataset()
    for part, count in zip(parts, [12864, 2748]):
        gru, lstm = dataset.source.load(part.split), previous.load(part.split)
        assert part.weather.shape == (count, 7, 13) and part.target.shape == (count, 221)
        assert part.weather.dtype == np.float64 and part.target.dtype == np.int64
        for reference in [gru, lstm]:
            for a, b in [(part.weather, reference.weather), (part.target, reference.target), (part.window_dates, reference.window_dates)]:
                np.testing.assert_array_equal(a, b)
            pd.testing.assert_frame_equal(part.static, reference.static)
            assert part.disease_ids == reference.disease_ids and part.query_ids == reference.query_ids
    assert not set(parts[0].query_ids) & set(parts[1].query_ids)


@pytest.mark.parametrize('date', ['2022-01-01', '2023-02-01', '2024-03-01'])
def test_D_minus_six_to_D_at_year_month_and_leap_boundaries(dataset, date):
    assert make_windows is gru_windows
    values, dates = make_windows(dataset.source.daily, [pd.Timestamp(date)])
    expected = pd.date_range(pd.Timestamp(date) - pd.Timedelta(days=6), date)
    np.testing.assert_array_equal(dates[0], expected.to_numpy())
    np.testing.assert_array_equal(values[0], dataset.source.daily.loc[expected].to_numpy())


def test_no_D_plus_one_access_and_no_imputation(dataset):
    anchor = pd.Timestamp('2023-06-10')
    expected = make_windows(dataset.source.daily, [anchor])[0]
    changed = dataset.source.daily.astype(float).copy()
    changed.loc[anchor + pd.Timedelta(days=1):anchor + pd.Timedelta(days=13)] = 99999
    np.testing.assert_array_equal(make_windows(changed, [anchor])[0], expected)
    with pytest.raises(ValueError, match='Incomplete'):
        make_windows(changed.drop(anchor - pd.Timedelta(days=3)), [anchor])


def test_scaler_mapping_and_normalized_inputs_are_identical_to_GRU(parts, processor):
    state = read_json(GRU / 'data/shared/preprocessor.json')
    assert state == processor.state == TrainPreprocessor().fit(parts[0]).state
    before = copy.deepcopy(processor.state)
    for part in parts:
        for a, b in zip(processor.transform(part), TrainPreprocessor(state).transform(part)):
            np.testing.assert_array_equal(a, b)
        arrays = processor.transform(part)
        assert [a.dtype for a in arrays] == [np.dtype('float32'), np.dtype('int64'), np.dtype('float32')]
    processor.transform(replace(parts[1], weather=parts[1].weather + 10000))
    assert processor.state == before
    with pytest.raises(ValueError, match='Train only'):
        TrainPreprocessor().fit(parts[1])


def test_inherited_protocol_and_original_coverage_contract():
    cfg, old = config(), read_json(GRU / 'configs/experiment.json')
    assert all(cfg[k] == v for k, v in old.items() if k != 'trials')
    assert cfg['kernel_size'] == 3 and cfg['dilations'] == [1, 2]
    assert cfg['trials'] == [{'name': 'tcn_c32', 'channels': 32}, {'name': 'tcn_c64', 'channels': 64}]
    data = read_json(GRU / 'data/shared/manifest.json')
    assert len(data['hospital_unobserved_global_dates']) == 40
    assert data['target_contract']['missing_valid_pair_means'] == 0
    assert all(p['purge_days'] == 13 for p in data['purge'])
    assert data['split_counts'] == {'train': 12864, 'validation': 2748, 'test': 2772}


def test_evaluator_parity_and_zero_relevance_policy(parts):
    assert evaluate is lstm_evaluate
    part = parts[1].subset(24)
    p = np.ones_like(part.target, dtype=float)
    assert evaluate(part, p)[0] == canonical_evaluate(part.target, p, part.query_ids, part.disease_ids)[0]
    with pytest.raises(ValueError, match='disease order'):
        evaluate(part, p, disease_ids=part.disease_ids[::-1])
    with pytest.raises(ValueError, match='query order'):
        evaluate(part, p, query_ids=part.query_ids[::-1])
    empty = evaluate(replace(part, target=np.zeros_like(part.target)), p)[0]
    assert empty['NDCG@5'] is None and empty['Recall@5'] is None and empty['zero_relevance_queries'] == 24


@pytest.mark.parametrize('family', ['multioutput_gru', 'multioutput_lstm'])
def test_Test_cannot_open_before_TCN_refit_or_with_previous_family_lock(dataset, artifact_dir, family):
    before = list(dataset.source.shared.access_log)
    with pytest.raises(ValueError, match='TCN Test forbidden'):
        dataset.load('test')
    path = artifact_dir / 'old_family.json'
    save_json(path, {'family': family, 'stage': 'FINAL_REFITS_COMPLETE', 'scope': 'full'})
    with pytest.raises(ValueError, match='Invalid TCN final lock'):
        dataset.load('test', final_lock=path)
    assert dataset.source.shared.access_log == before
