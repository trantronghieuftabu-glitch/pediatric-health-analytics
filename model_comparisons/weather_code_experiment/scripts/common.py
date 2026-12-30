"""Research-only helpers. All writes stay beneath weather_code_experiment."""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
import socket
import sys
import time
import numpy as np
import pandas as pd
import lightgbm as lgb
from sklearn.metrics import precision_score, recall_score, f1_score, roc_auc_score, average_precision_score, mean_poisson_deviance

EXP = Path(__file__).resolve().parents[1]
ROOT = EXP.parents[1]
COUNT = ROOT / 'weather_disease_ai_count_v2'
V3 = ROOT / 'weather_disease_ai_v3'
WC = 'weather_code_current'
BASE_CATS = ['age_group', 'gender', 'season']

def block_network():
    def forbidden(*args, **kwargs):
        raise RuntimeError('Network forbidden during data audit/training/evaluation')
    socket.socket.connect = socket.socket.connect_ex = forbidden

def sha(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as f:
        for block in iter(lambda: f.read(1048576), b''): h.update(block)
    return h.hexdigest()

def read_json(path): return json.loads(Path(path).read_text(encoding='utf-8-sig'))
def write_json(path, value):
    path = Path(path).resolve()
    if not path.is_relative_to(EXP): raise RuntimeError('Write outside experiment')
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False)+'\n', encoding='utf-8')

def manifest(family):
    path = V3/'deployment/lightgbm_h14_weather/model_manifest.json' if family == 'v3' else COUNT/'models/final_221/manifest.json'
    return path, read_json(path)

def disease_ids(): return [str(x) for x in manifest('v3')[1]['disease_order']]
def feature_order(): return manifest('v3')[1]['feature_order']
def ids(split): return pd.read_csv(COUNT/f'data/splits/{split}_query_ids.csv', dtype=str).query_id.tolist()

def load_contexts(family):
    source = V3 if family == 'v3' else COUNT
    return pd.read_csv(source/'data/processed/contexts.csv.gz', dtype={'query_id': str}).set_index('query_id', drop=False)

def load_counts(query_ids, diseases):
    # Select rows before parsing, as in the original research protocol.
    import gzip, io
    selected = set(query_ids); lines = []
    with gzip.open(COUNT/'data/processed/targets_count_h14.csv.gz', 'rt', encoding='utf-8') as f:
        lines.append(f.readline())
        lines.extend(line for line in f if line.split(',', 1)[0].strip('"') in selected)
    t = pd.read_csv(io.StringIO(''.join(lines)), dtype={'query_id': str, 'disease_group_id': str})
    assert not t.duplicated(['query_id', 'disease_group_id']).any()
    assert np.equal(t.case_count_h14, np.floor(t.case_count_h14)).all() and (t.case_count_h14 > 0).all()
    qi = {x:i for i,x in enumerate(query_ids)}; di = {x:i for i,x in enumerate(diseases)}
    t = t[t.disease_group_id.isin(di)]
    y = np.zeros((len(query_ids), len(diseases)), dtype=np.int64)
    y[t.query_id.map(qi).to_numpy(), t.disease_group_id.map(di).to_numpy()] = t.case_count_h14.to_numpy()
    return y

def encode(frame, mapping, weather_categorical=False, known_codes=None):
    out = frame[feature_order()].copy()
    for column in BASE_CATS:
        out[column] = out[column].fillna('Không rõ').astype(str).map(mapping[column]).fillna(-1).astype('int32')
    out['month'] = pd.to_numeric(out['month']).astype('int16')
    for column in out.columns:
        if column not in BASE_CATS + ['month']: out[column] = pd.to_numeric(out[column], errors='raise')
    if weather_categorical:
        weather = out[WC]
        valid = weather.notna() & (weather >= 0) & (weather == np.floor(weather)) & weather.isin(known_codes)
        out[WC] = weather.where(valid, -1).astype('int32')
    return out

def train_mapping(frame):
    return {col: {value:i for i,value in enumerate(sorted(frame[col].fillna('Không rõ').astype(str).unique()))} for col in BASE_CATS}

def original_model(family, disease):
    path, m = manifest(family)
    row = next(x for x in m['models'] if str(x['disease_id' if family=='v3' else 'disease_group_id']) == disease)
    return path.parent/row['model_path'], row

def original_mapping(family):
    return read_json(V3/'final_test/lightgbm_ovr_h3_h7_h14/model_metadata/category_mappings.json') if family=='v3' else read_json(COUNT/'configs/dataset_config.json')['category_mappings']

def ranking(y, pred, family):
    k = min(5, y.shape[1]); relevant = y > 0
    order = np.argsort(-pred, axis=1, kind='stable')[:, :k]
    hit = np.take_along_axis(relevant, order, axis=1).sum(axis=1)
    valid = relevant.sum(axis=1) > 0
    gain = relevant.astype(float) if family == 'v3' else y.astype(float)
    discounts = 1/np.log2(np.arange(2, k+2))
    dcg = (np.take_along_axis(gain, order, axis=1)*discounts).sum(axis=1)
    ideal = (np.sort(gain, axis=1)[:, ::-1][:,:k]*discounts).sum(axis=1)
    return {'Precision@5':float((hit/k).mean()), 'Recall@5':float((hit[valid]/relevant.sum(axis=1)[valid]).mean()),
            'NDCG@5':float((dcg[valid]/ideal[valid]).mean()), 'queries':len(y), 'zero_relevance_queries':int((~valid).sum()),
            'relevance':'has_case_h14 > 0', 'ndcg_gain':'binary' if family=='v3' else 'linear_count', 'tie_break':'stable manifest disease order'}

def metric_one(y, p, family):
    if family == 'v3':
        b = p >= .5
        return {'F1':float(f1_score(y,b,zero_division=0)), 'Precision':float(precision_score(y,b,zero_division=0)),
                'Recall':float(recall_score(y,b,zero_division=0)),
                'ROC_AUC':float(roc_auc_score(y,p)) if np.unique(y).size==2 else None,
                'Average_Precision':float(average_precision_score(y,p)) if np.any(y) else None}
    return {'MAE':float(np.abs(y-p).mean()), 'RMSE':float(np.sqrt(np.square(y-p).mean())),
            'Mean_Poisson_Deviance':float(mean_poisson_deviance(y,np.maximum(p,1e-15)))}

def metrics(y,p,family,diseases):
    result = metric_one(y.reshape(-1),p.reshape(-1),family)
    result.update(ranking(y,p,family))
    rows = [{'disease_group_id':d, 'positive_queries':int((y[:,i]>0).sum()), **metric_one(y[:,i],p[:,i],family)} for i,d in enumerate(diseases)]
    if family=='v3':
        for k in ['F1','Precision','Recall','ROC_AUC','Average_Precision']:
            valid = [row[k] for row in rows if row[k] is not None]
            result['macro_'+k] = float(np.mean(valid)) if valid else None
    return result,rows
