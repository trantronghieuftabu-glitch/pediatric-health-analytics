"""LSTM study orchestration. Old code is imported, never patched or rewritten."""
import argparse
import time
import numpy as np
import pandas as pd
from poisson_bench.evaluation.metrics import choose_trial
from .common import (EXPERIMENT, ROOT, GRU, POISSON, read_json, save_json, save_csv,
                     sha, versions, config, run_path, assert_before_test, offline)
from .dataset import LSTMDataset, preprocessing, prepare
from .model import CountLSTM, predict, load_checkpoint, seed_everything
from .training import fit_stage
from .evaluation import evaluate, save_predictions


def validate_recipe(base):
    recipe = read_json(base / 'recipe.json')
    if recipe['config'] != config():
        raise ValueError('Configuration changed after training started')
    for rel, digest in recipe['scientific_hashes'].items():
        if sha(EXPERIMENT / rel) != digest:
            raise ValueError('Scientific LSTM source/data changed: ' + rel)
    # The manifest locks borrowed GRU/M2 sources too, not just LSTM files.
    for rel, digest in read_json(EXPERIMENT / 'data/shared/manifest.json')['source_hashes'].items():
        if sha(ROOT / rel) != digest:
            raise ValueError('Borrowed source changed: ' + rel)
    return recipe


def train(run, smoke=False, resume=False):
    assert_before_test()
    base = run_path(run)
    if base.exists() and not resume:
        raise FileExistsError('Run exists; never overwrite')
    if resume and not base.exists():
        raise FileNotFoundError('Interrupted run not found')
    if (base / 'final_lock.json').exists():
        raise FileExistsError('Final refit already completed')
    cfg = config()
    if resume:
        recipe = validate_recipe(base)
        smoke = recipe['scope'] == 'smoke'
    else:
        base.mkdir(parents=True)
        paths = [p for p in (EXPERIMENT / 'src').rglob('*.py') if p.name not in ('report.py', 'safety.py')]
        paths += [EXPERIMENT / 'configs/experiment.json', EXPERIMENT / 'data/shared/manifest.json']
        recipe = {'family': 'multioutput_lstm', 'scope': 'smoke' if smoke else 'full',
                  'config': cfg, 'versions': versions(), 'device': 'cpu', 'Test_labels_parsed': False,
                  'scientific_hashes': {str(p.relative_to(EXPERIMENT)): sha(p) for p in paths},
                  'protocol_difference_from_GRU': 'temporal encoder and separate stage storage only; hyperparameters/data/preprocessing/evaluator/epoch update loop unchanged'}
        save_json(base / 'recipe.json', recipe)
    ds = LSTMDataset()
    train_part, val = ds.load('train'), ds.load('validation')
    if smoke:
        train_part, val = train_part.subset(cfg['smoke']['train_contexts']), val.subset(cfg['smoke']['validation_contexts'])
    processor = preprocessing()
    epochs = cfg['smoke']['epochs'] if smoke else cfg['max_epochs']
    recipe_hash = sha(base / 'recipe.json')
    results = [fit_stage(base / 'selection' / t['name'], t, processor, train_part, val,
                         cfg, recipe_hash, epochs, 'selection') for t in cfg['trials']]
    selected = choose_trial(results)
    lock = base / 'selection_lock.json'
    if lock.exists():
        if read_json(lock)['selected'] != selected:
            raise ValueError('Resume would change locked choice')
    else:
        save_json(lock, {'selected': selected, 'all_trials': results, 'recipe_sha256': recipe_hash,
                         'Test_used': False, 'access_log': ds.access_log})
    if not (base / 'predictions/validation_metrics.json').exists():
        model = CountLSTM(cfg, selected['architecture'], processor.state)
        model.load_state_dict(load_checkpoint(EXPERIMENT / selected['checkpoint'])['state_dict'])
        save_predictions(base / 'predictions', val, predict(model, processor.transform(val)))
    final = fit_stage(base / 'final', selected['architecture'], processor, train_part, val,
                      cfg, recipe_hash, selected['best_epoch'], 'final')
    if not (base / 'validation_summary.csv').exists():
        save_csv(base / 'validation_summary.csv', pd.DataFrame([
            {'trial': r['trial'], 'parameters': r['parameters'], 'best_epoch': r['best_epoch'],
             'epochs_ran': r['epochs_ran'], 'seconds': r['seconds'], **r['metrics']} for r in results]))
    final.update(stage='FINAL_REFITS_COMPLETE', family='multioutput_lstm', scope=recipe['scope'],
                 manifest_sha256=sha(EXPERIMENT / 'data/shared/manifest.json'),
                 dataset_manifest_sha256=sha(POISSON / 'data/shared/manifest.json'),
                 selection_lock=str(lock.relative_to(EXPERIMENT)), selection_lock_sha256=sha(lock),
                 preprocessor_sha256=sha(GRU / 'data/shared/preprocessor.json'),
                 output_width=221, access_log=ds.access_log)
    save_json(base / 'final_lock.json', final)
    print('LSTM TRAINING COMPLETE', selected['trial'], selected['best_epoch'], selected['metrics']['NDCG@5'], 'Test unopened', flush=True)


def evaluate_test(run):
    base = run_path(run)
    if (base / 'test_access_lock.json').exists():
        raise FileExistsError('LSTM Test already opened; saved-artifact analysis only')
    recipe = validate_recipe(base)
    final = read_json(base / 'final_lock.json')
    selection = read_json(base / 'selection_lock.json')
    if final['scope'] != 'full' or final['best_epoch'] != selection['selected']['best_epoch'] or final['output_width'] != 221:
        raise ValueError('Incomplete or inconsistent final refit')
    save_json(base / 'test_access_lock.json', {'final_lock_sha256': sha(base / 'final_lock.json'),
              'selected_before_Test': selection['selected']['trial'], 'no_further_training': True})
    ds = LSTMDataset()
    part = ds.load('test', final_lock=base / 'final_lock.json')
    processor = preprocessing()
    seed_everything(recipe['config']['seed'], recipe['config']['threads'])
    started = time.perf_counter()
    model = CountLSTM(recipe['config'], selection['selected']['architecture'], processor.state)
    model.load_state_dict(load_checkpoint(EXPERIMENT / final['checkpoint'])['state_dict'])
    prediction = predict(model, processor.transform(part))
    inference_seconds = time.perf_counter() - started
    metrics = save_predictions(base / 'predictions', part, prediction)
    prior = read_json(GRU / 'artifacts/runs/full_v1/test_results.json')
    comparison = []
    for row in prior['comparison']:
        algorithm = row['algorithm']
        path = (GRU / 'artifacts/runs/full_v1/predictions/test_gru.npz' if algorithm == 'multioutput_gru'
                else POISSON / f'artifacts/runs/full_v1/predictions/test_{algorithm}.npz')
        archive = np.load(path, allow_pickle=False)
        if not np.array_equal(archive['actual'], part.target):
            raise ValueError('Old benchmark actuals do not match')
        measured, _, _ = evaluate(part, archive['prediction'], archive['query_ids'].astype(str), archive['disease_ids'].astype(str))
        for key in ['NDCG@5', 'MAE', 'RMSE', 'Precision@5', 'Recall@5', 'Mean_Poisson_Deviance']:
            if abs(measured[key] - row[key]) > 1e-10:
                raise ValueError('Old benchmark metric parity failed')
        comparison.append({'algorithm': algorithm, 'Validation_NDCG@5': row['Validation_NDCG@5'], **measured})
    comparison.append({'algorithm': 'multioutput_lstm', 'Validation_NDCG@5': selection['selected']['metrics']['NDCG@5'], **metrics})
    save_csv(base / 'comparison.csv', pd.DataFrame(comparison))
    save_json(base / 'test_results.json', {'metrics': metrics, 'comparison': comparison,
              'inference_seconds_including_load': inference_seconds, 'Test_access_log': ds.access_log,
              'selected_by_Validation': selection['selected']['trial'], 'selection_changed_after_Test': False,
              'old_actual_ID_metrics_parity': True, 'historical_Test_previously_seen': True})
    print('LSTM TEST COMPLETE', metrics['NDCG@5'], metrics['MAE'], flush=True)


def main():
    parser = argparse.ArgumentParser(description='Read-only reuse GRU interfaces, isolated LSTM study')
    parser.add_argument('step', choices=['prepare', 'smoke', 'full', 'resume', 'evaluate', 'report', 'safety'])
    parser.add_argument('--run')
    args = parser.parse_args()
    offline()
    run = args.run or ('smoke_v1' if args.step == 'smoke' else 'full_v1')
    if args.step == 'prepare':
        prepare()
    elif args.step in ('smoke', 'full', 'resume'):
        train(run, smoke=args.step == 'smoke', resume=args.step == 'resume')
    elif args.step == 'evaluate':
        evaluate_test(run)
    elif args.step == 'report':
        from .report import build_report
        build_report(run)
    else:
        from .safety import verify
        verify()
