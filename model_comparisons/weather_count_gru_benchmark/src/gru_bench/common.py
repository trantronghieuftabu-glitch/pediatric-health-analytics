"""Paths, provenance and exclusive artifact writes for this study only."""
import hashlib
import importlib.util
import importlib.metadata
import json
import os
from pathlib import Path
import socket
import sys

EXPERIMENT = Path(__file__).resolve().parents[2]
ROOT = EXPERIMENT.parents[1]
M2 = ROOT / 'weather_disease_ai_count_v2'
POISSON = ROOT / 'model_comparisons/weather_count_poisson_benchmark'
STATIC_ORDER = ('age_group', 'gender', 'month', 'season', 'day_of_year_sin', 'day_of_year_cos')
CAT_ORDER = ('age_group', 'gender', 'season')
NUM_ORDER = ('month', 'day_of_year_sin', 'day_of_year_cos')


def read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def sha(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def object_sha(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()


def output(path):
    path = Path(path).resolve()
    if not path.is_relative_to(EXPERIMENT):
        raise ValueError('Write outside isolated GRU module')
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def save_json(path, value):
    with output(path).open('x', encoding='utf-8') as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2, allow_nan=False)
        handle.write('\n')


def save_csv(path, frame):
    with output(path).open('x', encoding='utf-8', newline='') as handle:
        frame.to_csv(handle, index=False)


def save_npz(path, **arrays):
    import numpy as np
    with output(path).open('xb') as handle:
        np.savez_compressed(handle, **arrays)


def config():
    return read_json(EXPERIMENT / 'configs/experiment.json')


def offline():
    sys.dont_write_bytecode = True
    os.environ.setdefault('MPLCONFIGDIR', str(EXPERIMENT / '.cache/matplotlib'))
    def forbidden(*args, **kwargs):
        raise RuntimeError('Network forbidden during GRU computation')
    socket.socket.connect = socket.socket.connect_ex = forbidden


def borrow_m2(filename):
    """Import the frozen local formula without importing app lifecycle or writing pyc."""
    path = M2 / 'src' / filename
    spec = importlib.util.spec_from_file_location('_gru_readonly_' + path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def versions():
    return {name: importlib.metadata.version(name) for name in
            ['torch', 'numpy', 'pandas', 'scipy', 'scikit-learn', 'matplotlib']}


def run_path(name):
    if not name or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-' for c in name):
        raise ValueError('Unsafe run name')
    return EXPERIMENT / 'artifacts/runs' / name


def assert_before_test():
    if list((EXPERIMENT / 'artifacts/runs').glob('*/test_access_lock.json')):
        raise RuntimeError('GRU Test opened; further scientific fitting/tuning forbidden')
