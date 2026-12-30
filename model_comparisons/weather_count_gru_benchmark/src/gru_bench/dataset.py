"""Real daily windows and Train-only normalization, reusing canonical M2 labels."""
from dataclasses import dataclass
import numpy as np
import pandas as pd
from poisson_bench.dataset.shared import M2Dataset, validate_ids
from .common import (EXPERIMENT, ROOT, M2, POISSON, STATIC_ORDER, CAT_ORDER,
                     NUM_ORDER, borrow_m2, read_json, sha, save_json, object_sha)


def daily_current():
    weather = borrow_m2('prepare_weather_data.py')
    features = borrow_m2('build_features.py')
    hourly, metadata = weather.read_weather_hourly(M2 / 'data/raw/weather/weather_hcm_history.csv')
    times = pd.DatetimeIndex(hourly.time)
    expected = pd.date_range(times.min(), times.max(), freq='h')
    if not times.equals(expected) or len(times) % 24 or times[0].hour != 0 or times[-1].hour != 23 or metadata['invalid_timestamps']:
        raise ValueError('Hourly weather must be complete, continuous and unique')
    if hourly.drop(columns='time').isna().any().any():
        raise ValueError('Missing hourly weather; no imputation permitted')
    if not np.isfinite(hourly.drop(columns='time').to_numpy(dtype=float)).all():
        raise ValueError('Nonfinite hourly weather')
    daily = weather.build_daily_weather(hourly)
    all_weather, _, _ = features.build_weather_features(daily)
    order = [c for c in read_json(M2 / 'configs/dataset_config.json')['feature_order'] if c.endswith('_current')]
    if len(order) != 13 or len(set(order)) != len(order):
        raise ValueError('Audited M2 daily contract is not 13 unique current features')
    result = all_weather.set_index('anchor_date')[order]
    if not np.isfinite(result.to_numpy(dtype=float)).all():
        raise ValueError('Invalid daily inputs')
    return result, order


def make_windows(daily, anchors):
    dates = pd.to_datetime(anchors).to_numpy(dtype='datetime64[ns]')
    matrix = dates[:, None] + np.arange(-6, 1)[None, :].astype('timedelta64[D]')
    positions = daily.index.get_indexer(matrix.reshape(-1))
    if (positions < 0).any() or not daily.index.is_unique or not daily.index.is_monotonic_increasing:
        raise ValueError('Incomplete, duplicate or unordered seven-day weather')
    values = daily.to_numpy(dtype=np.float64)[positions].reshape(len(dates), 7, daily.shape[1])
    if not np.isfinite(values).all():
        raise ValueError('Nonfinite weather window')
    return values, matrix


@dataclass
class SequencePartition:
    split: str
    query_ids: tuple
    disease_ids: tuple
    weather: np.ndarray
    static: pd.DataFrame
    target: np.ndarray
    window_dates: np.ndarray
    daily_order: tuple

    def subset(self, count):
        return SequencePartition(self.split, self.query_ids[:count], self.disease_ids,
                                 self.weather[:count], self.static.iloc[:count].copy(),
                                 self.target[:count], self.window_dates[:count], self.daily_order)


class SequenceDataset:
    def __init__(self):
        self.shared = M2Dataset()
        self.daily, order = daily_current()
        self.daily_order = tuple(order)
        self.access_log = []
        manifest = EXPERIMENT / 'data/shared/manifest.json'
        if manifest.exists():
            data = read_json(manifest)
            for rel, digest in data['borrowed_source_hashes'].items():
                if sha(ROOT / rel) != digest:
                    raise ValueError('Borrowed source changed: ' + rel)
            if list(self.daily_order) != data['daily_feature_order']:
                raise ValueError('Daily feature order changed')

    def load(self, split, final_lock=None):
        borrowed_lock = None
        if split == 'test':
            if final_lock is None:
                raise ValueError('Test forbidden before GRU final refit')
            locked = read_json(final_lock)
            if locked.get('stage') != 'FINAL_REFITS_COMPLETE' or locked.get('family') != 'multioutput_gru':
                raise ValueError('Invalid GRU final lock')
            if locked['gru_manifest_sha256'] != sha(EXPERIMENT / 'data/shared/manifest.json'):
                raise ValueError('GRU manifest changed')
            if sha(EXPERIMENT / locked['checkpoint']) != locked['checkpoint_sha256']:
                raise ValueError('GRU final checkpoint changed')
            if sha(EXPERIMENT / locked['selection_lock']) != locked['selection_lock_sha256']:
                raise ValueError('GRU selection lock changed')
            borrowed_lock = final_lock
        part = self.shared.load(split, test_lock=borrowed_lock)
        weather, dates = make_windows(self.daily, part.dates)
        static = part.raw[list(STATIC_ORDER)].reset_index(drop=True)
        # The last step must equal the 13 current M2 features for every context.
        expected = part.raw[list(self.daily_order)].to_numpy(dtype=float)
        if not np.allclose(weather[:, -1], expected, rtol=0, atol=1e-10):
            raise ValueError('Daily D weather differs from M2 context')
        validate_ids(list(part.query_ids), 'query IDs')
        validate_ids(list(part.disease_ids), 'disease IDs')
        self.access_log.append({'split': split, 'contexts': len(part.query_ids), 'labels_parsed': True,
                                'current_D_parity_max_error': float(np.max(np.abs(weather[:, -1] - expected)))})
        return SequencePartition(split, part.query_ids, part.disease_ids, weather,
                                 static, part.target, dates, self.daily_order)


class TrainPreprocessor:
    def __init__(self, state=None):
        self.state = state

    def fit(self, part):
        if self.state is not None:
            raise ValueError('Preprocessor already fitted; do not refit on Validation')
        if part.split != 'train':
            raise ValueError('Preprocessing can fit Train only')
        if part.weather.shape != (len(part.query_ids), 7, len(part.daily_order)):
            raise ValueError('Invalid weather shape for scaler')
        if not np.isfinite(part.weather).all():
            raise ValueError('Nonfinite weather cannot fit scaler')
        if part.target.shape != (len(part.query_ids), len(part.disease_ids)) or not np.isfinite(part.target).all():
            raise ValueError('Invalid target shape/values')
        if (part.target < 0).any() or (part.target % 1 != 0).any():
            raise ValueError('Targets must be nonnegative integer counts')
        flat = part.weather.reshape(-1, part.weather.shape[-1])
        numeric = part.static[list(NUM_ORDER)].to_numpy(dtype=float)
        mapping = {c: {v: i for i, v in enumerate(sorted(part.static[c].unique()))} for c in CAT_ORDER}
        self.state = {
            'fit_split': 'train', 'fit_query_ids_sha256': object_sha(list(part.query_ids)),
            'fit_contexts': len(part.query_ids), 'daily_order': list(part.daily_order),
            'static_order': list(STATIC_ORDER), 'disease_ids': list(part.disease_ids),
            'weather_mean': flat.mean(axis=0).tolist(),
            'weather_scale': np.where(flat.std(axis=0) > 0, flat.std(axis=0), 1).tolist(),
            'numeric_mean': numeric.mean(axis=0).tolist(),
            'numeric_scale': np.where(numeric.std(axis=0) > 0, numeric.std(axis=0), 1).tolist(),
            'category_mapping': mapping,
            'train_target_mean_for_initial_bias': part.target.mean(axis=0).tolist(),
            'normalization_weighting': 'all Train context x timestep observations; repeated dates retained'}
        return self

    def transform(self, part):
        state = self.state
        if state is None or state['fit_split'] != 'train':
            raise ValueError('Missing Train-only preprocessing state')
        if list(part.daily_order) != state['daily_order'] or list(part.disease_ids) != state['disease_ids']:
            raise ValueError('Feature or disease order mismatch')
        if list(part.static.columns) != state['static_order']:
            raise ValueError('Static feature order mismatch')
        weather = (part.weather - np.asarray(state['weather_mean'])) / np.asarray(state['weather_scale'])
        numeric = (part.static[list(NUM_ORDER)].to_numpy(dtype=float) - state['numeric_mean']) / state['numeric_scale']
        cats = []
        for name in CAT_ORDER:
            values = part.static[name].map(state['category_mapping'][name])
            if values.isna().any():
                raise ValueError('Unknown category: ' + name)
            cats.append(values.to_numpy(dtype=np.int64))
        if not np.isfinite(weather).all() or not np.isfinite(numeric).all():
            raise ValueError('Nonfinite normalized inputs')
        return (weather.astype('float32'), np.column_stack(cats), numeric.astype('float32'))


def prepare():
    if (EXPERIMENT / 'data/shared/manifest.json').exists():
        raise FileExistsError('Shared GRU manifest exists; do not overwrite')
    ds = SequenceDataset()
    tr, va = ds.load('train'), ds.load('validation')
    processor = TrainPreprocessor().fit(tr)
    processor.transform(va)
    source_paths = [M2 / 'src/prepare_weather_data.py', M2 / 'src/build_features.py',
                    M2 / 'data/raw/weather/weather_hcm_history.csv',
                    POISSON / 'data/shared/manifest.json', POISSON / 'reports/comparison.json',
                    POISSON / 'src/poisson_bench/dataset/shared.py',
                    POISSON / 'src/poisson_bench/evaluation/metrics.py',
                    POISSON / 'src/poisson_bench/common.py']
    shared = ds.shared.manifest
    borrowed = {str(p.relative_to(ROOT)): sha(p) for p in source_paths}
    borrowed.update(shared['source_hashes'])
    manifest = {'family': 'multioutput_gru', 'daily_feature_order': list(ds.daily_order),
                'daily_feature_count': len(ds.daily_order), 'sequence_days': 7,
                'sequence_order': 'D-6,D-5,D-4,D-3,D-2,D-1,D',
                'static_feature_order': list(STATIC_ORDER), 'disease_ids': list(tr.disease_ids),
                'split_counts': shared['split_counts'], 'purge': shared['purge'],
                'target_contract': shared['target_contract'],
                'hospital_unobserved_global_dates': shared['hospital_unobserved_global_dates'],
                'm2_dataset_manifest_sha256': sha(POISSON / 'data/shared/manifest.json'),
                'borrowed_source_hashes': borrowed, 'raw_hourly_to_daily': 'frozen M2 functions, rounded current features',
                'Train_weather_shape': list(tr.weather.shape), 'Validation_weather_shape': list(va.weather.shape),
                'target_width': len(tr.disease_ids), 'Test_labels_opened': False,
                'representation_difference': '13 daily values at each of seven steps, including past daily weather codes; M2 uses aggregates and current-day code only',
                'no_patient_workbook_copy': True, 'no_hospital_history_input': True}
    save_json(EXPERIMENT / 'data/shared/preprocessor.json', processor.state)
    save_json(EXPERIMENT / 'data/shared/manifest.json', manifest)
    save_json(EXPERIMENT / 'reports/audit/dataset_checks.json', {
        'status': 'PASS', 'access_log': ds.access_log, 'Test_labels_parsed': False,
        'daily_days': len(ds.daily), 'feature_count': len(ds.daily_order),
        'current_D_parity_max_error': max(x['current_D_parity_max_error'] for x in ds.access_log), 'Train_weather_shape': list(tr.weather.shape),
        'Validation_weather_shape': list(va.weather.shape), 'static_semantic_features': 6,
        'target_width': 221, 'normalization_fit_split': 'train', 'unknown_coverage_dates_retained': 40})
    print('GRU DATA READY', tr.weather.shape, va.weather.shape, '221 outputs; Test unopened', flush=True)
