"""Read-only GRU data/preprocessing reuse, with a separate LSTM Test gate."""
import numpy as np
from gru_bench.dataset import SequenceDataset, SequencePartition, TrainPreprocessor, make_windows
from gru_bench.common import STATIC_ORDER
from .common import EXPERIMENT, GRU, POISSON, ROOT, read_json, sha, object_sha, save_json


class LSTMDataset:
    def __init__(self):
        self.source = SequenceDataset()
        self.access_log = []
        path = EXPERIMENT / 'data/shared/manifest.json'
        if path.exists():
            for rel, digest in read_json(path)['source_hashes'].items():
                if sha(ROOT / rel) != digest:
                    raise ValueError('Referenced GRU/M2 source changed: ' + rel)

    def load(self, split, final_lock=None):
        if split != 'test':
            part = self.source.load(split)
        else:
            if final_lock is None:
                raise ValueError('LSTM Test forbidden before final refit')
            locked = read_json(final_lock)
            if locked.get('stage') != 'FINAL_REFITS_COMPLETE' or locked.get('family') != 'multioutput_lstm' or locked.get('scope') != 'full':
                raise ValueError('Invalid LSTM final lock')
            if locked['manifest_sha256'] != sha(EXPERIMENT / 'data/shared/manifest.json'):
                raise ValueError('LSTM shared manifest changed')
            for rel, digest in [(locked['checkpoint'], locked['checkpoint_sha256']),
                                (locked['selection_lock'], locked['selection_lock_sha256'])]:
                if sha(EXPERIMENT / rel) != digest:
                    raise ValueError('LSTM final/selection checkpoint changed')
            if locked['fit_splits'] != ['train', 'validation'] or locked['early_stopping'] is not False:
                raise ValueError('LSTM final refit contract mismatch')
            # Canonical labels are borrowed directly after the LSTM-specific gate.
            # We do not forge a GRU family lock or modify any old module globals.
            raw = self.source.shared.load('test', test_lock=final_lock)
            weather, dates = make_windows(self.source.daily, raw.dates)
            if not np.array_equal(weather[:, -1], raw.raw[list(self.source.daily_order)].to_numpy(dtype=float)):
                raise ValueError('LSTM daily D values differ from canonical M2')
            part = SequencePartition('test', raw.query_ids, raw.disease_ids, weather,
                                     raw.raw[list(STATIC_ORDER)].reset_index(drop=True),
                                     raw.target, dates, self.source.daily_order)
        self.access_log.append({'split': split, 'contexts': len(part.query_ids), 'labels_parsed': True})
        return part


def preprocessing():
    state = read_json(GRU / 'data/shared/preprocessor.json')
    if state['fit_split'] != 'train' or state['fit_contexts'] != 12864:
        raise ValueError('GRU preprocessor is not the original Train-only fit')
    return TrainPreprocessor(state)


def prepare():
    destination = EXPERIMENT / 'data/shared/manifest.json'
    if destination.exists():
        raise FileExistsError('LSTM manifest exists; not overwriting')
    ds = LSTMDataset()
    train, val = ds.load('train'), ds.load('validation')
    processor = preprocessing()
    if processor.state['fit_query_ids_sha256'] != object_sha(list(train.query_ids)):
        raise ValueError('Train preprocessing membership mismatch')
    processor.transform(train)
    processor.transform(val)
    source = read_json(GRU / 'data/shared/manifest.json')
    hashes = dict(source['borrowed_source_hashes'])
    paths = list((GRU / 'src').rglob('*.py')) + [GRU / 'configs/experiment.json',
             GRU / 'data/shared/manifest.json', GRU / 'data/shared/preprocessor.json',
             GRU / 'reports/comparison.json', GRU / 'requirements.txt']
    hashes.update({str(p.relative_to(ROOT)): sha(p) for p in paths})
    manifest = {'family': 'multioutput_lstm', 'source_hashes': hashes,
                'sequence': source['sequence_order'], 'daily_feature_order': source['daily_feature_order'],
                'static_order': source['static_feature_order'], 'disease_ids': source['disease_ids'],
                'split_counts': source['split_counts'], 'purge': source['purge'],
                'target_contract': source['target_contract'],
                'hospital_unobserved_global_dates': source['hospital_unobserved_global_dates'],
                'preprocessor_path': str((GRU / 'data/shared/preprocessor.json').relative_to(ROOT)),
                'preprocessor_sha256': sha(GRU / 'data/shared/preprocessor.json'),
                'Train_weather_shape': list(train.weather.shape), 'Validation_weather_shape': list(val.weather.shape),
                'same_GRU_information_representation_scaler_and_mappings': True,
                'no_dataset_or_label_rebuild': True, 'Test_labels_opened': False}
    save_json(destination, manifest)
    save_json(EXPERIMENT / 'reports/audit/dataset_checks.json', {
        'status': 'PASS', 'access_log': ds.access_log, 'Test_labels_opened': False,
        'weather_shapes': [list(train.weather.shape), list(val.weather.shape)],
        'target_shapes': [list(train.target.shape), list(val.target.shape)],
        'normalization': 'exact read-only GRU Train-only state, no refit', 'canonical_diseases': 221,
        'unknown_coverage_days_retained': len(source['hospital_unobserved_global_dates'])})
    print('LSTM DATA READY', train.weather.shape, val.weather.shape, '221 labels; Test unopened', flush=True)
