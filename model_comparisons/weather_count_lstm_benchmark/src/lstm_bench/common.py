"""LSTM-only write boundary; reuse pure provenance readers from GRU."""
import json
from pathlib import Path
import socket
import sys
from gru_bench.common import read_json, sha, object_sha, versions

EXPERIMENT = Path(__file__).resolve().parents[2]
ROOT = EXPERIMENT.parents[1]
GRU = ROOT / 'model_comparisons/weather_count_gru_benchmark'
POISSON = ROOT / 'model_comparisons/weather_count_poisson_benchmark'
M2 = ROOT / 'weather_disease_ai_count_v2'


def output(path):
    path = Path(path).resolve()
    if not path.is_relative_to(EXPERIMENT):
        raise ValueError('Write outside independent LSTM module')
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def save_json(path, value):
    with output(path).open('x', encoding='utf-8') as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2, allow_nan=False)
        handle.write('\n')


def save_csv(path, frame):
    with output(path).open('x', encoding='utf-8', newline='') as handle:
        frame.to_csv(handle, index=False)


def config():
    declared = read_json(EXPERIMENT / 'configs/experiment.json')
    cfg = read_json(ROOT / declared['inherit'])
    if [t['hidden_size'] for t in declared['trials']] != [32, 64]:
        raise ValueError('Only the two predeclared hidden sizes are allowed')
    cfg.update(trials=declared['trials'], family=declared['family'])
    return cfg


def run_path(name):
    if not name or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-' for c in name):
        raise ValueError('Unsafe run name')
    return EXPERIMENT / 'artifacts/runs' / name


def assert_before_test():
    if list((EXPERIMENT / 'artifacts/runs').glob('*/test_access_lock.json')):
        raise RuntimeError('LSTM Test opened; further scientific fitting forbidden')


def offline():
    sys.dont_write_bytecode = True
    def forbidden(*args, **kwargs):
        raise RuntimeError('Network forbidden during LSTM computation')
    socket.socket.connect = socket.socket.connect_ex = forbidden
