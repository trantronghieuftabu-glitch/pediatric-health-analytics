from pathlib import Path
import hashlib
import json
import socket
import importlib.metadata
import os

EXPERIMENT=Path(__file__).resolve().parents[2]
ROOT=EXPERIMENT.parents[1]
M2=ROOT/'weather_disease_ai_count_v2'
CATEGORIES=('age_group','gender','season')
ALGORITHMS=('lightgbm','xgboost','catboost')

def read_json(p): return json.loads(Path(p).read_text(encoding='utf-8-sig'))
def sha(p):
    h=hashlib.sha256()
    with Path(p).open('rb') as f:
        for b in iter(lambda:f.read(1048576),b''):h.update(b)
    return h.hexdigest()
def output(p):
    p=Path(p).resolve()
    if not p.is_relative_to(EXPERIMENT):raise ValueError('Output outside isolated benchmark')
    p.parent.mkdir(parents=True,exist_ok=True);return p
def save_json(p,obj,exclusive=False):
    p=output(p)
    with p.open('x' if exclusive else 'w',encoding='utf-8') as f:
        json.dump(obj,f,ensure_ascii=False,indent=2,allow_nan=False);f.write('\n')
def offline():
    os.environ.setdefault('OMP_NUM_THREADS','4')
    os.environ.setdefault('NUMBA_CACHE_DIR',str(EXPERIMENT/'.cache/numba'))
    os.environ.setdefault('MPLCONFIGDIR',str(EXPERIMENT/'.cache/matplotlib'))
    def forbidden(*a,**k):raise RuntimeError('Network forbidden during benchmark computation')
    socket.socket.connect=socket.socket.connect_ex=forbidden
def versions():
    return {p:importlib.metadata.version(p) for p in ['numpy','pandas','scipy','scikit-learn','lightgbm','xgboost','catboost','numba','llvmlite']}
def config(): return read_json(EXPERIMENT/'configs/common.json')
def model_config(algorithm):
    name='catboost_low_cardinality' if algorithm=='catboost' else algorithm
    return read_json(EXPERIMENT/f'configs/{name}.json')
