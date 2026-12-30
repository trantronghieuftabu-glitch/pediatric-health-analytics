"""TCN artifact ownership; pure provenance functions come from GRU."""
import json
import socket
from pathlib import Path
from gru_bench.common import read_json, sha, object_sha, versions

EXPERIMENT = Path(__file__).resolve().parents[2]
ROOT = EXPERIMENT.parents[1]
GRU = ROOT / 'model_comparisons/weather_count_gru_benchmark'
LSTM = ROOT / 'model_comparisons/weather_count_lstm_benchmark'
POISSON = ROOT / 'model_comparisons/weather_count_poisson_benchmark'
M2 = ROOT / 'weather_disease_ai_count_v2'


def output(path):
    path = Path(path).resolve()
    if not path.is_relative_to(EXPERIMENT):
        raise ValueError('Write outside TCN module')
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
    if declared['kernel_size'] != 3 or declared['dilations'] != [1, 2]:
        raise ValueError('Only the predeclared seven-day causal TCN is allowed')
    if declared['trials'] != [{'name': 'tcn_c32', 'channels': 32}, {'name': 'tcn_c64', 'channels': 64}]:
        raise ValueError('Exactly two predeclared channel configurations are required')
    cfg = read_json(ROOT / declared['inherit'])
    cfg.update({k: v for k, v in declared.items() if k != 'inherit'})
    return cfg


def run_path(name):
    if not name or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-' for c in name):
        raise ValueError('Unsafe run name')
    return EXPERIMENT / 'artifacts/runs' / name


def before_test():
    if list((EXPERIMENT / 'artifacts/runs').glob('*/test_access_lock.json')):
        raise RuntimeError('TCN Test opened; further scientific fitting/tuning forbidden')


def offline():
    def forbidden(*args, **kwargs):
        raise RuntimeError('Network forbidden during TCN computation')
    socket.socket.connect = socket.socket.connect_ex = forbidden
