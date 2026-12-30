"""Canonical sequence data imported unchanged, with TCN-local authorization."""
import numpy as np
from gru_bench.dataset import SequenceDataset, SequencePartition, make_windows
from gru_bench.common import STATIC_ORDER
from lstm_bench.dataset import preprocessing
from .common import EXPERIMENT, ROOT, GRU, LSTM, POISSON, read_json, sha, object_sha, save_json


class TCNDataset:
    def __init__(self):
        self.source = SequenceDataset()
        self.access_log = []
        path = EXPERIMENT / 'data/shared/manifest.json'
        if path.exists():
            for rel, digest in read_json(path)['source_hashes'].items():
                if sha(ROOT / rel) != digest:
                    raise ValueError('Borrowed dataset/protocol changed: ' + rel)

    def load(self, split, final_lock=None):
        if split != 'test':
            part = self.source.load(split)
        else:
            if final_lock is None:
                raise ValueError('TCN Test forbidden before final refit')
            auth = read_json(final_lock)
            if auth.get('family') != 'multioutput_tcn' or auth.get('stage') != 'FINAL_REFITS_COMPLETE' or auth.get('scope') != 'full':
                raise ValueError('Invalid TCN final lock')
            if auth['manifest_sha256'] != sha(EXPERIMENT / 'data/shared/manifest.json'):
                raise ValueError('TCN manifest changed')
            if auth['fit_splits'] != ['train', 'validation'] or auth['early_stopping'] is not False:
                raise ValueError('TCN refit contract mismatch')
            for rel, digest in [(auth['checkpoint'], auth['checkpoint_sha256']),
                                (auth['selection_lock'], auth['selection_lock_sha256'])]:
                if sha(EXPERIMENT / rel) != digest:
                    raise ValueError('TCN final/selection artifact changed')
            raw = self.source.shared.load('test', test_lock=final_lock)
            weather, dates = make_windows(self.source.daily, raw.dates)
            if not np.array_equal(weather[:, -1], raw.raw[list(self.source.daily_order)].to_numpy(dtype=float)):
                raise ValueError('Current D values differ from M2')
            part = SequencePartition('test', raw.query_ids, raw.disease_ids, weather,
                                     raw.raw[list(STATIC_ORDER)].reset_index(drop=True), raw.target, dates, self.source.daily_order)
        self.access_log.append({'split': split, 'contexts': len(part.query_ids), 'labels_parsed': True})
        return part


def prepare():
    destination = EXPERIMENT / 'data/shared/manifest.json'
    if destination.exists():
        raise FileExistsError('TCN reference manifest already exists')
    dataset = TCNDataset()
    train, val = dataset.load('train'), dataset.load('validation')
    processor = preprocessing()
    if processor.state['fit_query_ids_sha256'] != object_sha(list(train.query_ids)):
        raise ValueError('Preprocessor was fitted to different Train membership')
    processor.transform(train)
    processor.transform(val)
    old = read_json(LSTM / 'data/shared/manifest.json')
    sources = dict(old['source_hashes'])
    paths = list((LSTM / 'src').rglob('*.py')) + [LSTM / 'data/shared/manifest.json',
             LSTM / 'configs/experiment.json', LSTM / 'reports/comparison.json', LSTM / 'requirements.txt']
    sources.update({str(p.relative_to(ROOT)): sha(p) for p in paths})
    manifest = {k: old[k] for k in ['sequence', 'daily_feature_order', 'static_order', 'disease_ids',
                'split_counts', 'purge', 'target_contract', 'hospital_unobserved_global_dates',
                'preprocessor_path', 'preprocessor_sha256']}
    manifest.update(family='multioutput_tcn', source_hashes=sources,
                    Train_weather_shape=list(train.weather.shape), Validation_weather_shape=list(val.weather.shape),
                    same_GRU_LSTM_information_representation_and_preprocessing=True, Test_labels_opened=False)
    save_json(destination, manifest)
    save_json(EXPERIMENT / 'reports/audit/dataset_checks.json', {
        'status': 'PASS', 'access_log': dataset.access_log, 'Test_labels_opened': False,
        'weather_shapes': [list(train.weather.shape), list(val.weather.shape)],
        'target_shapes': [list(train.target.shape), list(val.target.shape)],
        'Train_only_scaler_and_mappings': 'exact read-only GRU state, no refit',
        'unknown_hospital_coverage_days_preserved': len(old['hospital_unobserved_global_dates'])})
    print('TCN DATA READY', train.weather.shape, val.weather.shape, '221 outputs; Test unopened', flush=True)
