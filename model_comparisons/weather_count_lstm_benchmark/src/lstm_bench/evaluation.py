"""Borrow the exact evaluator; only artifact projection is LSTM-local."""
import gzip
import numpy as np
import pandas as pd
from gru_bench.evaluation import evaluate
from .common import output, save_json, save_csv


def save_predictions(folder, part, prediction):
    metrics, groups, ranking = evaluate(part, prediction)
    with output(folder / f'{part.split}_lstm.npz').open('xb') as handle:
        np.savez_compressed(handle, actual=part.target, prediction=prediction,
                            query_ids=np.asarray(part.query_ids), disease_ids=np.asarray(part.disease_ids),
                            model=np.asarray('multioutput_lstm'), split=np.asarray(part.split))
    frame = pd.DataFrame({'query_id': np.repeat(part.query_ids, len(part.disease_ids)),
                          'disease_group_id': np.tile(part.disease_ids, len(part.query_ids)),
                          'actual_count_h14': part.target.reshape(-1),
                          'predicted_count_h14': prediction.reshape(-1),
                          'model': 'multioutput_lstm', 'split': part.split})
    with output(folder / f'{part.split}_lstm_long.csv.gz').open('xb') as raw:
        with gzip.GzipFile(fileobj=raw, mode='wb', mtime=0) as compressed:
            compressed.write(frame.to_csv(index=False).encode('utf-8'))
    save_csv(folder / f'{part.split}_per_disease.csv', pd.DataFrame(groups))
    save_csv(folder / f'{part.split}_query_ranking.csv', pd.DataFrame({'query_id': part.query_ids, 'NDCG@5': ranking}))
    save_json(folder / f'{part.split}_metrics.json', metrics)
    return metrics
