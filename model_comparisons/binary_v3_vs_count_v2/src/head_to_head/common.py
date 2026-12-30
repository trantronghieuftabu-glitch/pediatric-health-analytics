import hashlib
import json
import socket
from pathlib import Path

STUDY = Path(__file__).resolve().parents[2]
ROOT = STUDY.parents[1]
EUREKA = ROOT.parents[1] / 'Thực tập/Fullstack_2/ThucTap-main/weather_disease_ai_v3'
M2 = ROOT / 'weather_disease_ai_count_v2'
V3_BUNDLE = EUREKA / 'deployment/lightgbm_h14_weather'
V3_TEST = EUREKA / 'final_test/lightgbm_ovr_h3_h7_h14'
V3_VAL = EUREKA / 'benchmarks/lightgbm_ovr_h3_h7_h14/artifacts/h14_with_weather'


def read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def sha(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_hash(path, expected):
    require(sha(path) == expected.lower(), f'Source hash mismatch: {path}')


def output(path):
    p = (STUDY / path).resolve()
    require(p.is_relative_to(STUDY), 'Write outside study forbidden')
    p.parent.mkdir(parents=True, exist_ok=True)
    return p


def save_json(path, value):
    with output(path).open('x', encoding='utf-8') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)


def offline():
    def denied(*args, **kwargs):
        raise RuntimeError('Network disabled in offline head-to-head study')
    socket.create_connection = denied
    socket.socket.connect = denied
    socket.socket.connect_ex = denied
