"""TCN selection -> immutable lock -> fixed refit -> one retrospective Test."""
import argparse
import time
import numpy as np
import pandas as pd
from poisson_bench.evaluation.metrics import choose_trial
from .common import (EXPERIMENT, ROOT, GRU, LSTM, POISSON, config, versions, sha,
                     read_json, save_json, save_csv, run_path, before_test, offline)
from .dataset import TCNDataset, preprocessing, prepare
from .model import CountTCN, predict, seed_everything, load_checkpoint
from .training import fit
from .evaluation import evaluate, persist


def verify_recipe(base):
    recipe = read_json(base / 'recipe.json')
    if recipe['config'] != config():
        raise ValueError('TCN configuration changed')
    for rel, digest in recipe['scientific_hashes'].items():
        if sha(EXPERIMENT / rel) != digest:
            raise ValueError('TCN scientific code/data changed: ' + rel)
    for rel, digest in read_json(EXPERIMENT / 'data/shared/manifest.json')['source_hashes'].items():
        if sha(ROOT / rel) != digest:
            raise ValueError('Borrowed source changed: ' + rel)
    return recipe


def train(run, smoke=False, resume=False):
    before_test()
    base = run_path(run)
    if base.exists() and not resume:
        raise FileExistsError('Run exists; do not overwrite')
    if resume and not base.exists():
        raise FileNotFoundError('No interrupted TCN run')
    if (base / 'final_lock.json').exists():
        raise FileExistsError('TCN final refit already complete')
    cfg = config()
    if resume:
        recipe = verify_recipe(base)
        smoke = recipe['scope'] == 'smoke'
    else:
        base.mkdir(parents=True)
        paths = [p for p in (EXPERIMENT / 'src').rglob('*.py') if p.name not in ('report.py', 'safety.py')]
        paths += [EXPERIMENT / 'configs/experiment.json', EXPERIMENT / 'data/shared/manifest.json']
        recipe = {'family': 'multioutput_tcn', 'scope': 'smoke' if smoke else 'full', 'config': cfg,
                  'versions': versions(), 'device': 'cpu', 'Test_labels_parsed': False,
                  'scientific_hashes': {str(p.relative_to(EXPERIMENT)): sha(p) for p in paths},
                  'protocol_difference': 'two causal Conv1d/ReLU layers instead of recurrent encoder; no residual or temporal normalization; shared static/head and optimization/preprocessing/evaluator unchanged'}
        save_json(base / 'recipe.json', recipe)
    dataset = TCNDataset()
    train_part, validation = dataset.load('train'), dataset.load('validation')
    if smoke:
        train_part = train_part.subset(cfg['smoke']['train_contexts'])
        validation = validation.subset(cfg['smoke']['validation_contexts'])
    processor = preprocessing()
    budget = cfg['smoke']['epochs'] if smoke else cfg['max_epochs']
    recipe_hash = sha(base / 'recipe.json')
    trials = [fit(base / 'selection' / trial['name'], trial, processor, train_part, validation,
                  cfg, recipe_hash, budget, 'selection') for trial in cfg['trials']]
    chosen = choose_trial(trials)
    lock = base / 'selection_lock.json'
    if lock.exists():
        if read_json(lock)['selected'] != chosen:
            raise ValueError('Resumed choice differs from selection lock')
    else:
        save_json(lock, {'selected': chosen, 'all_trials': trials, 'recipe_hash': recipe_hash,
                         'access_log': dataset.access_log, 'Test_used': False})
    if not (base / 'predictions/validation_metrics.json').exists():
        network = CountTCN(cfg, chosen['architecture'], processor.state)
        network.load_state_dict(load_checkpoint(EXPERIMENT / chosen['checkpoint'])['state_dict'])
        persist(base / 'predictions', validation, predict(network, processor.transform(validation)))
    final = fit(base / 'final', chosen['architecture'], processor, train_part, validation,
                cfg, recipe_hash, chosen['best_epoch'], 'final')
    if not (base / 'validation_summary.csv').exists():
        save_csv(base / 'validation_summary.csv', pd.DataFrame([
            {'trial': t['trial'], 'parameters': t['parameters'], 'best_epoch': t['best_epoch'],
             'epochs_ran': t['epochs_ran'], 'seconds': t['seconds'], **t['metrics']} for t in trials]))
    final.update(stage='FINAL_REFITS_COMPLETE', family='multioutput_tcn', scope=recipe['scope'],
                 manifest_sha256=sha(EXPERIMENT / 'data/shared/manifest.json'),
                 dataset_manifest_sha256=sha(POISSON / 'data/shared/manifest.json'),
                 selection_lock=str(lock.relative_to(EXPERIMENT)), selection_lock_sha256=sha(lock),
                 preprocessor_sha256=sha(GRU / 'data/shared/preprocessor.json'), output_width=221,
                 access_log=dataset.access_log)
    save_json(base / 'final_lock.json', final)
    print('TCN TRAINING COMPLETE', chosen['trial'], chosen['best_epoch'], chosen['metrics']['NDCG@5'], 'Test unopened', flush=True)


def evaluate_test(run):
    base = run_path(run)
    if (base / 'test_access_lock.json').exists():
        raise FileExistsError('TCN Test already opened; analyze saved outputs only')
    recipe = verify_recipe(base)
    final, selected = read_json(base / 'final_lock.json'), read_json(base / 'selection_lock.json')['selected']
    if final['scope'] != 'full' or final['best_epoch'] != selected['best_epoch'] or final['output_width'] != 221 or final['receptive_field'] != 7:
        raise ValueError('TCN final refit is incomplete/inconsistent')
    save_json(base / 'test_access_lock.json', {'final_lock_sha256': sha(base / 'final_lock.json'),
              'chosen_before_Test': selected['trial'], 'no_further_training': True})
    dataset = TCNDataset()
    test = dataset.load('test', final_lock=base / 'final_lock.json')
    processor = preprocessing()
    seed_everything(recipe['config']['seed'], recipe['config']['threads'])
    start = time.perf_counter()
    network = CountTCN(recipe['config'], selected['architecture'], processor.state)
    network.load_state_dict(load_checkpoint(EXPERIMENT / final['checkpoint'])['state_dict'])
    prediction = predict(network, processor.transform(test))
    inference_seconds = time.perf_counter() - start
    metrics = persist(base / 'predictions', test, prediction)
    comparison = []
    for previous in read_json(LSTM / 'artifacts/runs/full_v1/test_results.json')['comparison']:
        algorithm = previous['algorithm']
        paths = {'multioutput_gru': GRU / 'artifacts/runs/full_v1/predictions/test_gru.npz',
                 'multioutput_lstm': LSTM / 'artifacts/runs/full_v1/predictions/test_lstm.npz'}
        path = paths.get(algorithm, POISSON / f'artifacts/runs/full_v1/predictions/test_{algorithm}.npz')
        old = np.load(path, allow_pickle=False)
        if not np.array_equal(old['actual'], test.target):
            raise ValueError('Previous actual labels differ')
        measured, _, _ = evaluate(test, old['prediction'], old['query_ids'].astype(str), old['disease_ids'].astype(str))
        for key in ['NDCG@5', 'MAE', 'RMSE', 'Precision@5', 'Recall@5', 'Mean_Poisson_Deviance']:
            if abs(measured[key] - previous[key]) > 1e-10:
                raise ValueError('Previous benchmark metric parity failed')
        comparison.append({'algorithm': algorithm, 'Validation_NDCG@5': previous['Validation_NDCG@5'], **measured})
    comparison.append({'algorithm': 'multioutput_tcn', 'Validation_NDCG@5': selected['metrics']['NDCG@5'], **metrics})
    save_csv(base / 'comparison.csv', pd.DataFrame(comparison))
    save_json(base / 'test_results.json', {'metrics': metrics, 'comparison': comparison,
              'inference_seconds_including_load': inference_seconds, 'Test_access_log': dataset.access_log,
              'five_previous_actual_ID_metrics_match': True, 'historical_Test_previously_seen': True,
              'selection_changed_after_Test': False, 'chosen_by_Validation': selected['trial']})
    print('TCN TEST COMPLETE', metrics['NDCG@5'], metrics['MAE'], flush=True)


def main():
    parser = argparse.ArgumentParser(description='Seven-day causal TCN, independent artifacts and Test gate')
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
