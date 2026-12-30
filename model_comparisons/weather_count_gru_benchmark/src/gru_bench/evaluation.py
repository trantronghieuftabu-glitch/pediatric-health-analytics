"""Identity-safe adapter; all metrics come from the completed Poisson study."""
import gzip
import numpy as np
import pandas as pd
from poisson_bench.evaluation.metrics import evaluate as shared_evaluate
from .common import output, save_npz, save_csv, save_json


def evaluate(part, prediction, query_ids=None, disease_ids=None):
    if query_ids is not None and tuple(query_ids) != part.query_ids:
        raise ValueError('Prediction query order mismatch')
    if disease_ids is not None and tuple(disease_ids) != part.disease_ids:
        raise ValueError('Prediction disease order mismatch')
    return shared_evaluate(part.target, prediction, part.query_ids, part.disease_ids)


def save_predictions(base, part, prediction):
    metrics, groups, ranking = evaluate(part, prediction)
    save_npz(base / f'{part.split}_gru.npz', actual=part.target, prediction=prediction,
             query_ids=np.asarray(part.query_ids), disease_ids=np.asarray(part.disease_ids),
             model=np.asarray('multioutput_gru'), split=np.asarray(part.split))
    frame = pd.DataFrame({
        'query_id': np.repeat(part.query_ids, len(part.disease_ids)),
        'disease_group_id': np.tile(part.disease_ids, len(part.query_ids)),
        'actual_count_h14': part.target.reshape(-1),
        'predicted_count_h14': prediction.reshape(-1),
        'model': 'multioutput_gru', 'split': part.split})
    with output(base / f'{part.split}_gru_long.csv.gz').open('xb') as raw:
        with gzip.GzipFile(fileobj=raw, mode='wb', mtime=0) as compressed:
            compressed.write(frame.to_csv(index=False).encode('utf-8'))
    save_csv(base / f'{part.split}_per_disease.csv', pd.DataFrame(groups))
    save_csv(base / f'{part.split}_query_ranking.csv', pd.DataFrame({'query_id': part.query_ids, 'NDCG@5': ranking}))
    save_json(base / f'{part.split}_metrics.json', metrics)
    return metrics
