"""Prepare, smoke, select, lock, refit and evaluate once. No production imports."""
import argparse
import time
import numpy as np
import pandas as pd
import torch
from poisson_bench.evaluation.metrics import choose_trial
from .common import (EXPERIMENT, POISSON, config, offline, read_json, save_json,
                     save_csv, sha, versions, run_path, assert_before_test)
from .dataset import SequenceDataset, TrainPreprocessor, prepare
from .model import CountGRU, predict, load_checkpoint
from .training import fit_trial, fit_final
from .evaluation import save_predictions, evaluate


def scientific_hashes():
    return {str(p.relative_to(EXPERIMENT)): sha(p) for p in (EXPERIMENT / 'src').rglob('*.py')
            if p.name not in ('report.py', 'safety.py')}


def validate_recipe(base):
    recipe = read_json(base / 'recipe.json')
    if recipe['config'] != config():
        raise ValueError('Experiment configuration changed after training started')
    for path, expected in recipe['scientific_source_hashes'].items():
        if sha(EXPERIMENT / path) != expected:
            raise ValueError('Scientific source changed after training started: ' + path)
    for name, expected in recipe['data_hashes'].items():
        if sha(EXPERIMENT / 'data/shared' / name) != expected:
            raise ValueError('Shared data/preprocessing manifest changed')
    return recipe


def train(run, smoke=False, resume=False):
    assert_before_test()
    base = run_path(run)
    cfg = config()
    if len(cfg['trials']) != 2:
        raise ValueError('Exactly the two predeclared GRU configurations are permitted')
    if base.exists() and not resume:
        raise FileExistsError('Run exists; explicit resume only, never overwrite artifacts')
    if resume and not base.exists():
        raise FileNotFoundError('No interrupted run to resume')
    if (base / 'final_lock.json').exists():
        raise FileExistsError('Final refit complete; do not train again')
    base.mkdir(parents=True, exist_ok=True)
    if resume:
        recipe = validate_recipe(base)
        smoke = recipe['scope'] == 'smoke'
    else:
        recipe = {'family': 'multioutput_gru', 'scope': 'smoke' if smoke else 'full',
                  'config': cfg, 'versions': versions(), 'seed': cfg['seed'],
                  'device': 'cpu', 'CUDA_available': torch.cuda.is_available(),
                  'scientific_source_hashes': scientific_hashes(),
                  'data_hashes': {name: sha(EXPERIMENT / 'data/shared' / name)
                                  for name in ['manifest.json', 'preprocessor.json']},
                  'Test_labels_parsed': False,
                  'normalization_fit': 'Train only; kept unchanged during final refit'}
        save_json(base / 'recipe.json', recipe)
    ds = SequenceDataset()
    tr, va = ds.load('train'), ds.load('validation')
    if smoke:
        tr, va = tr.subset(cfg['smoke']['train_contexts']), va.subset(cfg['smoke']['validation_contexts'])
    state = read_json(EXPERIMENT / 'data/shared/preprocessor.json')
    processor = TrainPreprocessor(state)
    epochs = cfg['smoke']['epochs'] if smoke else cfg['max_epochs']
    recipe_hash = sha(base / 'recipe.json')
    results = [fit_trial(base / 'selection' / trial['name'], trial, state, tr, va,
                         processor, cfg, recipe_hash, epochs) for trial in cfg['trials']]
    selected = choose_trial(results)
    selection_path = base / 'selection_lock.json'
    if selection_path.exists():
        locked = read_json(selection_path)
        if locked['selected'] != selected:
            raise ValueError('Resume would change locked selection')
    else:
        locked = {'stage': 'SELECTION_LOCKED', 'selected': selected, 'all_trials': results,
                  'recipe_sha256': recipe_hash, 'preprocessor_sha256': sha(EXPERIMENT / 'data/shared/preprocessor.json'),
                  'Test_used': False, 'access_log': ds.access_log, 'seed': cfg['seed']}
        save_json(selection_path, locked)
    prediction_folder = base / 'predictions'
    if not (prediction_folder / 'validation_metrics.json').exists():
        model = CountGRU(cfg, selected['architecture'], state)
        model.load_state_dict(load_checkpoint(EXPERIMENT / selected['best_checkpoint'])['state_dict'])
        save_predictions(prediction_folder, va, predict(model, processor.transform(va)))
    final = fit_final(base / 'final', selected, state, tr, va, processor, cfg, recipe_hash)
    summary_path = base / 'validation_summary.csv'
    if not summary_path.exists():
        save_csv(summary_path, pd.DataFrame([
            {'trial': r['trial'], 'best_epoch': r['best_epoch'], 'epochs_ran': r['epochs_ran'],
             'seconds': r['seconds'], 'parameters': r['parameters'], **r['metrics']}
            for r in results]))
    final.update({'stage': 'FINAL_REFITS_COMPLETE', 'family': 'multioutput_gru',
                  'scope': recipe['scope'], 'gru_manifest_sha256': sha(EXPERIMENT / 'data/shared/manifest.json'),
                  # Compatibility field checked by the borrowed canonical loader.
                  'dataset_manifest_sha256': ds.shared.manifest and sha(POISSON / 'data/shared/manifest.json'),
                  'selection_lock': str(selection_path.relative_to(EXPERIMENT)),
                  'selection_lock_sha256': sha(selection_path), 'recipe_sha256': recipe_hash,
                  'preprocessor_sha256': sha(EXPERIMENT / 'data/shared/preprocessor.json'),
                  'Test_used': False, 'access_log': ds.access_log,
                  'train_contexts': len(tr.query_ids), 'validation_contexts': len(va.query_ids),
                  'output_width': len(tr.disease_ids)})
    save_json(base / 'final_lock.json', final)
    print('GRU TRAINING COMPLETE', selected['trial'], 'best epoch', selected['best_epoch'],
          'Validation NDCG', selected['metrics']['NDCG@5'], 'Test unopened', flush=True)


def evaluate_test(run):
    base = run_path(run)
    if (base / 'test_access_lock.json').exists():
        raise FileExistsError('Test already opened; analyze saved predictions only')
    recipe = validate_recipe(base)
    final = read_json(base / 'final_lock.json')
    if final['scope'] != 'full' or final['output_width'] != 221:
        raise ValueError('Only full 221-output final refit may open Test')
    if final['fit_splits'] != ['train', 'validation'] or final['early_stopping'] is not False:
        raise ValueError('Final refit contract mismatch')
    selection = read_json(base / 'selection_lock.json')
    if final['epochs'] != selection['selected']['best_epoch']:
        raise ValueError('Final epoch was not locked by Validation')
    save_json(base / 'test_access_lock.json', {
        'final_lock_sha256': sha(base / 'final_lock.json'), 'recipe_sha256': sha(base / 'recipe.json'),
        'selected_before_Test': selection['selected']['trial'], 'no_further_training': True})
    ds = SequenceDataset()
    part = ds.load('test', final_lock=base / 'final_lock.json')
    state = read_json(EXPERIMENT / 'data/shared/preprocessor.json')
    processor = TrainPreprocessor(state)
    start = time.perf_counter()
    model = CountGRU(recipe['config'], selection['selected']['architecture'], state)
    model.load_state_dict(load_checkpoint(EXPERIMENT / final['checkpoint'])['state_dict'])
    prediction = predict(model, processor.transform(part))
    inference_seconds = time.perf_counter() - start
    metrics = save_predictions(base / 'predictions', part, prediction)
    comparison = []
    prior = read_json(POISSON / 'artifacts/runs/full_v1/test_results.json')
    old_selection = read_json(POISSON / 'artifacts/runs/full_v1/selection_lock.json')
    for summary in prior['summary']:
        algorithm = summary['algorithm']
        archive = np.load(POISSON / f'artifacts/runs/full_v1/predictions/test_{algorithm}.npz', allow_pickle=False)
        if not np.array_equal(archive['actual'], part.target):
            raise ValueError('Original benchmark actual labels differ')
        calculated, _, _ = evaluate(part, archive['prediction'], archive['query_ids'].astype(str), archive['disease_ids'].astype(str))
        for key in ['NDCG@5', 'MAE', 'RMSE', 'Precision@5', 'Recall@5', 'Mean_Poisson_Deviance']:
            if abs(calculated[key] - summary[key]) > 1e-10:
                raise ValueError('Original benchmark evaluator mismatch')
        comparison.append({'algorithm': algorithm,
                           'Validation_NDCG@5': old_selection['chosen'][algorithm]['metrics']['NDCG@5'],
                           **calculated})
    comparison.append({'algorithm': 'multioutput_gru',
                       'Validation_NDCG@5': selection['selected']['metrics']['NDCG@5'], **metrics})
    save_csv(base / 'comparison.csv', pd.DataFrame(comparison))
    save_json(base / 'test_results.json', {
        'metrics': metrics, 'comparison': comparison, 'inference_seconds_including_load': inference_seconds,
        'selected_by_Validation': selection['selected']['trial'], 'selection_changed_after_Test': False,
        'Test_access_log': ds.access_log, 'historical_Test_previously_seen': True,
        'borrowed_benchmark_actuals_IDs_metrics_match': True,
        'weather_shape': list(part.weather.shape), 'output_shape': list(prediction.shape)})
    print('GRU TEST COMPLETE', metrics['NDCG@5'], metrics['MAE'], flush=True)


def main():
    parser = argparse.ArgumentParser(description='Isolated 7-day multi-output GRU benchmark')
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
    elif args.step == 'safety':
        from .safety import verify
        verify()
